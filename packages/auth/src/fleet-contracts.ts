import { z } from "zod";
import {
  fleetMaintenanceCommandInput,
  fleetMaintenanceCommandOutput,
} from "./maintenance-contracts.js";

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

const calendarPeriod = {
  startAt: z.iso.datetime({ offset: true, precision: 3 }),
  endAt: z.iso.datetime({ offset: true, precision: 3 }),
  timeZone: z.string().min(1).max(100),
};

const calendarListInput = z.strictObject({
  action: z.literal("calendar-list"),
  startAt: z.iso.datetime({ precision: 3 }),
  endAt: z.iso.datetime({ precision: 3 }),
  offset,
  scope: z.discriminatedUnion("view", [
    z.strictObject({
      view: z.literal("equipment"),
      equipmentId: id.optional(),
    }),
    z.strictObject({
      view: z.literal("drivers"),
      driverUserId: userId.optional(),
    }),
    z.strictObject({ view: z.literal("mine") }),
    z.strictObject({ view: z.literal("overview") }),
  ]),
});
const equipmentAvailabilityInput = z.strictObject({
  action: z.literal("equipment-availability"),
  equipmentId: id,
  ...calendarPeriod,
});
const driverAvailabilityInput = z.strictObject({
  action: z.literal("driver-availability"),
  driverUserId: userId,
  ...calendarPeriod,
});
const unavailabilityCreateInput = z.strictObject({
  action: z.literal("unavailability-create"),
  equipmentId: id,
  ...calendarPeriod,
  reason: field(200).optional(),
});
const unavailabilityReleaseInput = z.strictObject({
  action: z.literal("unavailability-release"),
  equipmentId: id,
  id,
});

export const fleetCalendarCommandInput = z.discriminatedUnion("action", [
  calendarListInput,
  equipmentAvailabilityInput,
  driverAvailabilityInput,
  unavailabilityCreateInput,
  unavailabilityReleaseInput,
]);
export type FleetCalendarCommand = z.infer<typeof fleetCalendarCommandInput>;

export const fleetCommandInput = z.discriminatedUnion("action", [
  fleetCalendarCommandInput,
  fleetMaintenanceCommandInput,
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
    case "calendar-list":
      if (command.scope.view === "overview")
        return actor.role === "COMPANY_OWNER" || actor.role === "DRIVER";
      return command.scope.view === "mine"
        ? actor.role === "DRIVER"
        : actor.role === "COMPANY_OWNER";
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
    case "calendar-list":
    case "equipment-availability":
    case "driver-availability":
    case "equipment-list":
    case "equipment-read":
    case "maintenance-list":
    case "maintenance-read":
    case "maintenance-meters":
    case "maintenance-rule-list":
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

const calendarEventPeriod = { startAt: date, endAt: date };
const calendarEquipmentEvent = z.strictObject({
  id,
  kind: z.enum(["BOOKING", "UNAVAILABILITY"]),
  ...calendarEventPeriod,
  timeZone: z.string(),
  reason: z.string().max(200).nullable(),
  maintenanceId: id.optional(),
  equipmentId: id,
  equipment: z.strictObject({
    brand: z.string(),
    model: z.string(),
    registrationNumber: field(40),
  }),
});
const calendarDriverEvent = z.strictObject({
  kind: z.enum(["DRIVER_BOOKING", "DRIVER_BUSY"]),
  ...calendarEventPeriod,
  driverUserId: userId,
  driver: z.strictObject({ firstName: z.string(), lastName: z.string() }),
});
const calendarMyEvent = z.strictObject({
  kind: z.literal("MY_BOOKING"),
  id,
  ...calendarEventPeriod,
  timeZone: z.string(),
  companyName: z.string(),
});

export const fleetCalendarListOutput = z.strictObject({
  outcome: z.literal("found"),
  items: z
    .array(
      z.union([calendarEquipmentEvent, calendarDriverEvent, calendarMyEvent]),
    )
    .max(10000),
  hasMore: z.boolean(),
});
export const fleetAvailabilityOutput = z.strictObject({
  outcome: z.literal("found"),
  available: z.boolean(),
  reason: z.enum(["inactive", "occupied"]).nullable(),
});
export const fleetUnavailabilityCreatedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id,
});
export const fleetCalendarCommandOutput = z.union([
  fleetCalendarListOutput,
  fleetAvailabilityOutput,
  fleetUnavailabilityCreatedOutput,
  z.strictObject({ outcome: z.literal("saved") }),
]);

export const fleetCommandOutput = z.union([
  fleetCalendarCommandOutput,
  fleetMaintenanceCommandOutput,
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
