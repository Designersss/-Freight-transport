import "server-only";

import {
  fleetCommandInput,
  fleetDriverReadOutput,
  fleetEquipmentListOutput,
  fleetEquipmentReadOutput,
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

type EquipmentAccess<T> =
  | { kind: "allowed"; data: T }
  | { kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable" };

async function readFleetEquipment<T extends z.ZodType>(
  command: unknown,
  output: T,
): Promise<EquipmentAccess<z.infer<T>>> {
  const access = await readWorkspaceAccess();
  if (access.kind !== "allowed") return { kind: access.kind };
  if (access.profile.role !== "COMPANY_OWNER") return { kind: "denied" };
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

export function readWorkspaceEquipmentList(offset: number, archived: boolean) {
  return readFleetEquipment(
    { action: "equipment-list", offset, archived },
    fleetEquipmentListOutput,
  );
}

export function readWorkspaceEquipment(equipmentId: string, offset = 0) {
  return readFleetEquipment(
    { action: "equipment-read", equipmentId, offset },
    fleetEquipmentReadOutput,
  );
}
