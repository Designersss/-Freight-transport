import { z } from "zod";

const offset = z.number().int().min(0).max(10000);
const id = z.uuid();
const userId = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => !value.includes("\0"));
const status = z.enum(["ACTIVE", "MAINTENANCE", "ARCHIVED"]);
const companyStatus = z.enum(["ACTIVE", "BLOCKED"]);
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const rate = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/)
  .refine((value) => /[1-9]/.test(value));
const field = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !!value.trim() && !/\p{Cc}/u.test(value));
const details = {
  brand: field(120),
  model: field(120),
  registrationNumber: field(40),
};

const equipmentStatusInput = z.strictObject({
  action: z.literal("equipment-status"),
  equipmentId: id,
  status,
});
const driverEndInput = z.strictObject({
  action: z.literal("driver-end"),
  driverUserId: userId,
});
const driverAssignInput = z.strictObject({
  action: z.literal("driver-assign"),
  driverUserId: userId,
  equipmentId: id,
});
const driverUnassignInput = z.strictObject({
  action: z.literal("driver-unassign"),
  driverUserId: userId,
  equipmentId: id,
});
const driverRateInput = z.strictObject({
  action: z.literal("driver-rate"),
  driverUserId: userId,
  categoryId: id,
  hourlyRate: rate,
});

const equipmentCreateInput = z.strictObject({
  action: z.literal("equipment-create"),
  categoryId: id,
  ...details,
});
const equipmentUpdateInput = z.strictObject({
  action: z.literal("equipment-update"),
  equipmentId: id,
  ...details,
});
const invitationRevokeInput = z.strictObject({
  action: z.literal("invitation-revoke"),
  invitationId: id,
});

export const fleetOwnerMutationInput = z.discriminatedUnion("action", [
  equipmentCreateInput,
  equipmentUpdateInput,
  invitationRevokeInput,
  equipmentStatusInput,
  driverEndInput,
  driverAssignInput,
  driverUnassignInput,
  driverRateInput,
]);
export type FleetOwnerMutation = z.infer<typeof fleetOwnerMutationInput>;

export const fleetCommandInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("equipment-list"),
    offset,
    archived: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("equipment-read"),
    equipmentId: id,
    offset,
  }),
  equipmentCreateInput,
  equipmentUpdateInput,
  equipmentStatusInput,
  z.strictObject({
    action: z.literal("driver-list"),
    offset,
    ended: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("driver-read"),
    driverUserId: userId,
  }),
  driverEndInput,
  driverAssignInput,
  driverUnassignInput,
  driverRateInput,
  z.strictObject({ action: z.literal("invitation-list"), offset }),
  z.strictObject({ action: z.literal("invitation-create") }),
  invitationRevokeInput,
  z.strictObject({ action: z.literal("invitation-accept"), token }),
  z.strictObject({ action: z.literal("my-companies"), offset }),
  z.strictObject({ action: z.literal("my-company"), companyId: id }),
]);

export type FleetCommand = z.infer<typeof fleetCommandInput>;
export type FleetActor = {
  userId: string;
  role: "COMPANY_OWNER" | "DRIVER" | "DISPATCHER";
};

export function fleetCommandAllowed(actor: FleetActor, command: FleetCommand) {
  switch (command.action) {
    case "invitation-accept":
    case "my-companies":
    case "my-company":
      return actor.role === "DRIVER";
    default:
      return actor.role === "COMPANY_OWNER";
  }
}

export function fleetCommandWrites(command: FleetCommand) {
  switch (command.action) {
    case "equipment-list":
    case "equipment-read":
    case "driver-list":
    case "driver-read":
    case "invitation-list":
    case "my-companies":
    case "my-company":
      return false;
    default:
      return true;
  }
}

const date = z.iso.datetime();
const category = z.strictObject({
  id,
  nameRu: z.string(),
  nameEn: z.string(),
  active: z.boolean(),
});
const equipment = z.strictObject({
  id,
  brand: z.string(),
  model: z.string(),
  registrationNumber: field(40),
  status,
  category,
});
const membership = z.strictObject({
  driverUserId: userId,
  joinedAt: date,
  endedAt: date.nullable(),
  driver: z.strictObject({
    userId,
    firstName: z.string(),
    lastName: z.string(),
    status: z.enum(["ACTIVE", "DEACTIVATED"]),
    user: z.strictObject({ username: z.string().nullable() }),
  }),
});
const company = z.strictObject({ id, name: z.string() });
const driverCard = membership.extend({
  company: company.extend({ status: companyStatus }),
  equipment: z.array(equipment),
  rates: z.array(z.strictObject({ category, hourlyRate: rate })),
  eligibleCategories: z.array(category),
});
const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({ items: z.array(item).max(50), hasMore: z.boolean() });
const ownedPage = <T extends z.ZodType>(item: T) =>
  page(item).extend({ outcome: z.literal("found"), companyStatus });
const invitation = z.strictObject({
  id,
  createdAt: date,
  expiresAt: date,
  revokedAt: date.nullable(),
  acceptedAt: date.nullable(),
});

export const fleetDriverListOutput = ownedPage(membership);
export const fleetDriverReadOutput = z.strictObject({
  outcome: z.literal("found"),
  driver: driverCard,
});

export const fleetInvitationListOutput = ownedPage(invitation);
export const fleetInvitationCreatedOutput = z.strictObject({
  outcome: z.literal("created"),
  invitation: z.strictObject({ id, expiresAt: date }),
  token,
});
export const fleetInvitationJoinedOutput = z.strictObject({
  outcome: z.literal("joined"),
  companyId: id,
});

export const fleetEquipmentListOutput = ownedPage(equipment);
export const fleetEquipmentReadOutput = z.strictObject({
  outcome: z.literal("found"),
  equipment: equipment.extend({
    companyStatus,
    drivers: page(membership),
  }),
});
export const fleetEquipmentCreatedOutput = z.strictObject({
  outcome: z.literal("saved"),
  equipmentId: id,
});

export const fleetMyCompaniesOutput = page(
  z.strictObject({ company, joinedAt: date }),
).extend({ outcome: z.literal("found") });

export const fleetCommandOutput = z.union([
  fleetEquipmentListOutput,
  fleetDriverListOutput,
  fleetInvitationListOutput,
  fleetMyCompaniesOutput,
  fleetEquipmentReadOutput,
  fleetDriverReadOutput,
  fleetEquipmentCreatedOutput,
  z.strictObject({ outcome: z.literal("saved"), hourlyRate: rate }),
  z.strictObject({ outcome: z.enum(["saved", "revoked"]) }),
  fleetInvitationJoinedOutput,
  fleetInvitationCreatedOutput,
]);

export type FleetFailure =
  | "invalid"
  | "invalid-category"
  | "denied"
  | "not-found"
  | "archived"
  | "membership-exists"
  | "conflict";

export interface FleetDirectory {
  executeFleet(actor: FleetActor, command: FleetCommand): Promise<unknown>;
}
