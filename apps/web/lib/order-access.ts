import "server-only";

import {
  type OrderCommand,
  orderAttachmentCommandInput,
  orderAttachmentCommandOutput,
  orderCommandAllowed,
  orderCommandInput,
  orderDraftReadOutput,
  orderHistoryOutput,
  orderLabelsOutput,
  orderListOutput,
  orderNotesOutput,
  orderOccurrencesOutput,
  orderReadOutput,
  orderSeriesListOutput,
  orderSeriesTemplateOutput,
  orderTemplatesOutput,
} from "@freight/auth/contracts";
import type { z } from "zod";
import { readCabinetResource } from "./cabinet-access";
import { readWorkspaceAccess } from "./workspace-access";

type ReadAccess<T> =
  | { kind: "allowed"; data: T }
  | { kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable" };

async function readOrderResource<T extends z.ZodType>(
  command: Extract<
    OrderCommand,
    {
      action:
        | "list"
        | "read"
        | "read-draft"
        | "history"
        | "notes"
        | "labels"
        | "templates"
        | "series-list"
        | "series-template"
        | "series-occurrences";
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
  labelId?: string,
  archived = false,
) {
  return readOrderResource(
    {
      action: "list",
      offset,
      archived,
      ...(status === undefined ? {} : { status }),
      ...(labelId === undefined ? {} : { labelId }),
    },
    orderListOutput,
  );
}

export function readWorkspaceOrderSeries(offset: number) {
  return readOrderResource(
    { action: "series-list", offset },
    orderSeriesListOutput,
  );
}
export function readWorkspaceOrderSeriesTemplate(id: string) {
  return readOrderResource(
    { action: "series-template", id },
    orderSeriesTemplateOutput,
  );
}
export function readWorkspaceOrderOccurrences(id: string, offset: number) {
  return readOrderResource(
    { action: "series-occurrences", id, offset },
    orderOccurrencesOutput,
  );
}

export function readWorkspaceOrderTemplates(offset: number) {
  return readOrderResource(
    { action: "templates", offset },
    orderTemplatesOutput,
  );
}

export function readWorkspaceOrderLabels(id?: string) {
  return readOrderResource(
    { action: "labels", ...(id === undefined ? {} : { id }) },
    orderLabelsOutput,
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

type AttachmentPage = Extract<
  z.infer<typeof orderAttachmentCommandOutput>,
  { outcome: "found" }
>;

export async function readWorkspaceOrderAttachments(
  orderId: string,
): Promise<ReadAccess<AttachmentPage>> {
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed") return { kind: access.kind };
  if (
    access.profile.role !== "COMPANY_OWNER" &&
    access.profile.role !== "DISPATCHER"
  ) {
    return { kind: "denied" };
  }
  const parsed = orderAttachmentCommandInput.safeParse({
    action: "list",
    orderId,
  });
  if (!parsed.success || parsed.data.action !== "list")
    return { kind: "missing" };
  try {
    const response = await readCabinetResource(
      "orders/attachments",
      parsed.data,
    );
    if (response.status === 401) return { kind: "anonymous" };
    if (response.status === 403) return { kind: "denied" };
    if (response.status === 404) return { kind: "missing" };
    if (response.status === 429) return { kind: "limited" };
    if (!response.ok) return { kind: "unavailable" };
    const result = orderAttachmentCommandOutput.parse(await response.json());
    if (result.outcome !== "found") return { kind: "unavailable" };
    return { kind: "allowed", data: result };
  } catch {
    return { kind: "unavailable" };
  }
}
