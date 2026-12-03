import "server-only";

import {
  documentCommandInput,
  documentCommandOutput,
  type DocumentSubject,
  type FleetCalendarCommand,
  fleetCalendarListOutput,
  fleetCommandInput,
  fleetDriverListOutput,
  fleetDriverReadOutput,
  fleetEquipmentListOutput,
  fleetEquipmentReadOutput,
  fleetInvitationListOutput,
  fleetMaintenanceListOutput,
  fleetMaintenanceMetersOutput,
  fleetMaintenanceReadOutput,
  fleetMaintenanceRulesOutput,
  fleetMyCompaniesOutput,
  ownedCompany,
} from "@freight/auth/contracts";
import { cache } from "react";
import type { z } from "zod";
import { readCabinetAccess, readCabinetResource } from "./cabinet-access";

// Share only within a single server render, never across requests or users.
export const readWorkspaceAccess = cache(readCabinetAccess);

type CompanyAccess =
  | { kind: "allowed"; company: z.infer<typeof ownedCompany> }
  | { kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable" };

export const readWorkspaceCompany = cache(async (): Promise<CompanyAccess> => {
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed") return { kind: access.kind };
  if (access.profile.role !== "COMPANY_OWNER") return { kind: "denied" };
  try {
    const response = await readCabinetResource("company");
    if (response.status === 401) return { kind: "anonymous" };
    if (response.status === 403) return { kind: "denied" };
    if (response.status === 404) return { kind: "missing" };
    if (response.status === 429) return { kind: "limited" };
    if (!response.ok) return { kind: "unavailable" };
    return {
      kind: "allowed",
      company: ownedCompany.parse(await response.json()),
    };
  } catch {
    return { kind: "unavailable" };
  }
});

export function readFleetPageOffset(value: string | string[] | undefined) {
  if (typeof value !== "string" || !/^\d{1,5}$/.test(value)) return 0;
  const offset = Number(value);
  return offset <= 10000 && offset % 50 === 0 ? offset : 0;
}

type DriverAccess =
  | { kind: "allowed"; driver: z.infer<typeof fleetDriverReadOutput>["driver"] }
  | { kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable" };

export async function readWorkspaceDriver(
  driverUserId: string,
): Promise<DriverAccess> {
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed") return { kind: access.kind };
  if (access.profile.role !== "COMPANY_OWNER") return { kind: "denied" };
  const input = fleetCommandInput.safeParse({
    action: "driver-read",
    driverUserId,
  });
  if (!input.success) return { kind: "missing" };
  try {
    const response = await readCabinetResource("fleet", input.data);
    if (response.status === 401) return { kind: "anonymous" };
    if (response.status === 403) return { kind: "denied" };
    if (response.status === 404) return { kind: "missing" };
    if (response.status === 429) return { kind: "limited" };
    if (!response.ok) return { kind: "unavailable" };
    const { driver } = fleetDriverReadOutput.parse(await response.json());
    return { kind: "allowed", driver };
  } catch {
    return { kind: "unavailable" };
  }
}

type FleetReadAccess<T> =
  | { kind: "allowed"; data: T }
  | { kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable" };

async function readFleetResource<T extends z.ZodType>(
  command: unknown,
  output: T,
  role: "COMPANY_OWNER" | "DRIVER",
): Promise<FleetReadAccess<z.infer<T>>> {
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed") return { kind: access.kind };
  if (access.profile.role !== role) return { kind: "denied" };
  const input = fleetCommandInput.safeParse(command);
  if (!input.success) return { kind: "missing" };
  try {
    const response = await readCabinetResource("fleet", input.data);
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

export async function readWorkspaceDocuments(
  companyId: string,
  subject: DocumentSubject,
  offset: number,
): Promise<
  FleetReadAccess<
    Extract<z.infer<typeof documentCommandOutput>, { outcome: "found" }>
  >
> {
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed") return { kind: access.kind };
  if (access.profile.role === "DISPATCHER") return { kind: "denied" };
  const input = documentCommandInput.safeParse({
    action: "list",
    companyId,
    subject,
    offset,
  });
  if (!input.success || input.data.action !== "list")
    return { kind: "missing" };
  try {
    const response = await readCabinetResource("documents", input.data);
    if (response.status === 401) return { kind: "anonymous" };
    if (response.status === 403) return { kind: "denied" };
    if (response.status === 404) return { kind: "missing" };
    if (response.status === 429) return { kind: "limited" };
    if (!response.ok) return { kind: "unavailable" };
    const data = documentCommandOutput.parse(await response.json());
    return data.outcome === "found"
      ? { kind: "allowed", data }
      : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  }
}

export async function readWorkspaceCalendar(
  command: Extract<FleetCalendarCommand, { action: "calendar-list" }>,
) {
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed") return { kind: access.kind } as const;
  const role = access.profile.role;
  if (role === "DISPATCHER") return { kind: "denied" } as const;
  return readFleetResource(command, fleetCalendarListOutput, role);
}

export function readWorkspaceEquipmentList(offset: number, archived: boolean) {
  return readFleetResource(
    { action: "equipment-list", offset, archived },
    fleetEquipmentListOutput,
    "COMPANY_OWNER",
  );
}

export function readWorkspaceEquipment(equipmentId: string, offset = 0) {
  return readFleetResource(
    { action: "equipment-read", equipmentId, offset },
    fleetEquipmentReadOutput,
    "COMPANY_OWNER",
  );
}

export function readWorkspaceMaintenance(equipmentId: string, offset: number) {
  return readFleetResource(
    { action: "maintenance-list", equipmentId, offset },
    fleetMaintenanceListOutput,
    "COMPANY_OWNER",
  );
}

export function readWorkspaceMeters(equipmentId: string, offset: number) {
  return readFleetResource(
    { action: "maintenance-meters", equipmentId, offset },
    fleetMaintenanceMetersOutput,
    "COMPANY_OWNER",
  );
}

export function readWorkspaceMaintenanceWork(equipmentId: string, id: string) {
  return readFleetResource(
    { action: "maintenance-read", equipmentId, id },
    fleetMaintenanceReadOutput,
    "COMPANY_OWNER",
  );
}

export function readWorkspaceMaintenanceRules(
  equipmentId: string,
  offset: number,
) {
  return readFleetResource(
    { action: "maintenance-rule-list", equipmentId, offset },
    fleetMaintenanceRulesOutput,
    "COMPANY_OWNER",
  );
}

export function readWorkspaceDriverCompanies(offset: number) {
  return readFleetResource(
    { action: "my-companies", offset },
    fleetMyCompaniesOutput,
    "DRIVER",
  );
}

export function readWorkspaceDriverCompany(companyId: string) {
  return readFleetResource(
    { action: "my-company", companyId },
    fleetDriverReadOutput,
    "DRIVER",
  );
}

export function readWorkspaceDrivers(offset: number, ended: boolean) {
  return readFleetResource(
    { action: "driver-list", offset, ended },
    fleetDriverListOutput,
    "COMPANY_OWNER",
  );
}

export function readWorkspaceInvitations(offset: number) {
  return readFleetResource(
    { action: "invitation-list", offset },
    fleetInvitationListOutput,
    "COMPANY_OWNER",
  );
}
