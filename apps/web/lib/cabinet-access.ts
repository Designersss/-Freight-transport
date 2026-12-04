import "server-only";

import {
  type documentCommandInput,
  type FleetCommand,
  fleetCommandInput,
  fleetCommandWrites,
  type OrderCommand,
  orderAttachmentCommandInput,
  orderCommandInput,
  orderCommandWrites,
  publicProfile,
} from "@freight/auth/contracts";
import { forwardTrustedProxyIp } from "@freight/auth/proxy-ip";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { z } from "zod";
import { forwardAuth } from "./auth-proxy";
import { hasPublicSessionCookie } from "./session-cookie";

type Profile = z.infer<typeof publicProfile>;

type CabinetAccess =
  | { kind: "allowed"; profile: Profile }
  | { kind: "anonymous" | "denied" | "unavailable" };

type DocumentListCommand = Extract<
  z.infer<typeof documentCommandInput>,
  { action: "list" }
>;

type AttachmentListCommand = Extract<
  z.infer<typeof orderAttachmentCommandInput>,
  { action: "list" }
>;

export async function readCabinetResource(
  path: string,
  command?:
    | FleetCommand
    | DocumentListCommand
    | OrderCommand
    | AttachmentListCommand,
) {
  if (command) {
    let allowed = false;
    if (path === "orders") {
      const parsed = orderCommandInput.safeParse(command);
      allowed = parsed.success && !orderCommandWrites(parsed.data);
    } else if (path === "orders/attachments") {
      const parsed = orderAttachmentCommandInput.safeParse(command);
      allowed = parsed.success && parsed.data.action === "list";
    } else if (path === "documents") {
      allowed = command.action === "list" && "subject" in command;
    } else if (path === "fleet") {
      const parsed = fleetCommandInput.safeParse(command);
      allowed = parsed.success && !fleetCommandWrites(parsed.data);
    }
    if (!allowed) return new Response(null, { status: 400 });
  }
  const incoming = await headers();
  const cookie = incoming.get("cookie");
  if (!cookie) return new Response(null, { status: 401 });
  const forwarded = new Headers({ cookie });
  if (
    !forwardTrustedProxyIp(incoming, forwarded, process.env.AUTH_PROXY_SECRET)
  )
    return new Response(null, { status: 403 });
  const agent = incoming.get("user-agent");
  if (agent) forwarded.set("user-agent", agent);
  // Reuse the fixed-origin, no-store auth bridge; no Host or URL from clients.
  if (command) {
    forwarded.set("content-type", "application/json");
    forwarded.set(
      "origin",
      new URL(process.env.AUTH_WEB_ORIGIN ?? "http://127.0.0.1:3000").origin,
    );
  }
  return forwardAuth(
    new Request(`http://localhost/api/auth/${path}`, {
      headers: forwarded,
      ...(command ? { method: "POST", body: JSON.stringify(command) } : {}),
    }),
    path,
  );
}

function failure(status: number): CabinetAccess {
  if (status === 401) return { kind: "anonymous" };
  if (status === 403) return { kind: "denied" };
  return { kind: "unavailable" };
}

export async function readCabinetAccess(): Promise<CabinetAccess> {
  // Preference cookies alone do not identify a session. Avoid a rate-limited
  // authentication request for a signed-out visitor.
  if (!hasPublicSessionCookie(await cookies())) return { kind: "anonymous" };
  try {
    const result = await readCabinetResource("profile");
    if (!result.ok) return failure(result.status);
    const raw: unknown = await result.json();
    if (raw === null) return { kind: "denied" };
    // The profile endpoint already verifies the active principal and role.
    return { kind: "allowed", profile: publicProfile.parse(raw) };
  } catch {
    return { kind: "unavailable" };
  }
}

// Guest pages are redirected only after a valid server-side profile lookup.
export async function redirectAuthenticatedGuest() {
  if (!hasPublicSessionCookie(await cookies())) return;
  const access = await readCabinetAccess();
  if (access.kind === "allowed") redirect("/dashboard");
}
