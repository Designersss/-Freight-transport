import "server-only";

import {
  type FleetCommand,
  fleetCommandWrites,
  publicCabinet,
  publicProfile,
} from "@freight/auth/contracts";
import { forwardTrustedProxyIp } from "@freight/auth/proxy-ip";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { z } from "zod";
import { forwardAuth } from "./auth-proxy";
import { cabinetApiPaths } from "./cabinet-paths";
import { hasPublicSessionCookie } from "./session-cookie";

type Profile = z.infer<typeof publicProfile>;

type CabinetAccess =
  | { kind: "allowed"; profile: Profile }
  | { kind: "anonymous" | "denied" | "unavailable" };

export async function readCabinetResource(
  path: string,
  command?: FleetCommand,
) {
  if (command && (path !== "fleet" || fleetCommandWrites(command))) {
    return new Response(null, { status: 400 });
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
    const profile = publicProfile.parse(raw);
    const roleResponse = await readCabinetResource(
      cabinetApiPaths[profile.role].slice(1),
    );
    if (!roleResponse.ok) return failure(roleResponse.status);
    const access = publicCabinet.parse(await roleResponse.json());
    if (access.role !== profile.role) return { kind: "denied" };
    return { kind: "allowed", profile };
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
