import "server-only";

import {
  type OrderCommand,
  orderCommandAllowed,
  orderCommandInput,
  orderDraftReadOutput,
  orderHistoryOutput,
  orderListOutput,
  orderNotesOutput,
  orderReadOutput,
} from "@freight/auth/contracts";
import type { z } from "zod";
import { readCabinetResource } from "./cabinet-access";
import { readWorkspaceAccess } from "./workspace-access";

type ReadAccess<T> =
  | { kind: "allowed"; data: T }
  | { kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable" };

async function readOrderResource<T extends z.ZodType>(
  command: Exclude<
    OrderCommand,
    {
      action:
        | "save"
        | "save-draft"
        | "create-draft"
        | "note-create"
        | "note-edit"
        | "note-delete";
    }
  >,
  output: T,
): Promise<ReadAccess<z.infer<T>>> {
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed") return { kind: access.kind };
  const parsed = orderCommandInput.safeParse(command);
  if (!parsed.success) return { kind: "missing" };
  if (!orderCommandAllowed(access.profile, parsed.data))
    return { kind: "denied" };
  try {
    const response = await readCabinetResource("orders", parsed.data);
    if (response.status === 401) return { kind: "anonymous" };
    if (response.status === 403) return { kind: "denied" };
    if (response.status === 404) return { kind: "missing" };
    if (response.status === 429) return { kind: "limited" };
    if (!response.ok) return { kind: "unavailable" };
    return { kind: "allowed", data: output.parse(await response.json()) };
  } catch {
    return { kind: "unavailable" };
  }
}

export function readWorkspaceOrders(
  offset: number,
  status?: "DRAFT" | "SUBMITTED",
) {
  return readOrderResource(
    { action: "list", offset, ...(status === undefined ? {} : { status }) },
    orderListOutput,
  );
}

export function readWorkspaceOrder(id: string) {
  return readOrderResource({ action: "read", id }, orderReadOutput);
}

export function readWorkspaceOrderDraft(id: string) {
  return readOrderResource({ action: "read-draft", id }, orderDraftReadOutput);
}

export function readWorkspaceOrderHistory(id: string) {
  return readOrderResource({ action: "history", id }, orderHistoryOutput);
}

export function readWorkspaceOrderNotes(id: string) {
  return readOrderResource({ action: "notes", id }, orderNotesOutput);
}
