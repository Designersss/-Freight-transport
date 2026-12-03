import { Prisma } from "../generated/client/index.js";
import { lockOwnedCompany } from "./company-access.js";
import type { DatabaseClient } from "./index.js";
import { appendOutboxEvent } from "./outbox.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const decimalPattern = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/;

type MaintenanceRuleSettings = {
  title: string;
} & (
  | {
      unit: "DAYS" | "MONTHS";
      interval: number;
      dueDate: string;
      warningDays?: number;
    }
  | {
      unit: "ODOMETER" | "ENGINE_HOURS";
      interval: string;
      dueValue: string;
      warningValue: string;
    }
);

export type CreateMaintenanceRuleInput = MaintenanceRuleSettings & {
  id: string;
};

function dateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

export function maintenanceLocalDate(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    calendar: "iso8601",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value;
  return dateOnly(`${part("year")}-${part("month")}-${part("day")}`);
}

export function nextMaintenanceDate(
  from: string,
  unit: "DAYS" | "MONTHS",
  interval: number,
) {
  const date = dateOnly(from);
  if (
    !date ||
    !Number.isInteger(interval) ||
    interval < 1 ||
    interval > (unit === "MONTHS" ? 120 : 3650)
  ) {
    return null;
  }
  if (unit === "DAYS") {
    date.setUTCDate(date.getUTCDate() + interval);
  } else {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + interval + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  }
  const value = date.toISOString().slice(0, 10);
  return dateOnly(value) ? value : null;
}

function parseRule(input: MaintenanceRuleSettings) {
  if ("dueDate" in input) {
    const dueDate = dateOnly(input.dueDate);
    const warning = input.warningDays ?? 7;
    if (
      !dueDate ||
      !nextMaintenanceDate(input.dueDate, input.unit, input.interval) ||
      !Number.isInteger(warning) ||
      warning < 0 ||
      warning > 3650
    ) {
      return null;
    }
    return {
      unit: input.unit,
      interval: input.interval,
      warning,
      dueDate,
      dueValue: null,
    };
  }
  if (
    !decimalPattern.test(input.interval) ||
    !decimalPattern.test(input.dueValue) ||
    !decimalPattern.test(input.warningValue) ||
    new Prisma.Decimal(input.interval).lte(0)
  ) {
    return null;
  }
  return {
    unit: input.unit,
    interval: input.interval,
    warning: input.warningValue,
    dueDate: null,
    dueValue: input.dueValue,
  };
}

function conflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ["P2002", "P2034"].includes(error.code)
  );
}

export async function createMaintenanceRule(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  input: CreateMaintenanceRuleInput,
) {
  const title = input.title.trim();
  const values = parseRule(input);
  if (
    !uuidPattern.test(input.id) ||
    !uuidPattern.test(equipmentId) ||
    !title ||
    title.length > 200 ||
    /\p{Cc}/u.test(input.title) ||
    !values
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(async (tx) => {
      const company = await lockOwnedCompany(tx, ownerUserId);
      if (!company) return { outcome: "denied" as const };
      const equipment = await tx.companyEquipment.findFirst({
        where: { id: equipmentId, companyId: company.id },
        select: { status: true },
      });
      if (!equipment) return { outcome: "not-found" as const };
      if (equipment.status === "ARCHIVED") {
        return { outcome: "archived" as const };
      }
      const profile = await tx.userProfile.findUniqueOrThrow({
        where: { userId: ownerUserId },
        select: { timeZone: true },
      });
      const rule = await tx.equipmentMaintenanceRule.create({
        data: {
          ...values,
          id: input.id,
          title,
          equipmentId,
          companyId: company.id,
          timeZone: profile.timeZone,
        },
        select: { id: true, revision: true },
      });
      await appendOutboxEvent(tx, {
        eventType: "maintenance.rule.created.v1",
        aggregateId: rule.id,
        payload: {
          companyId: company.id,
          equipmentId,
          actorUserId: ownerUserId,
        },
      });
      return { outcome: "saved" as const, ...rule };
    });
  } catch (error) {
    if (conflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

export type MaintenanceRuleAction =
  | { action: "edit"; revision: number; settings: MaintenanceRuleSettings }
  | { action: "advance"; revision: number; maintenanceId: string }
  | { action: "archive"; revision: number };

export async function changeMaintenanceRule(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  id: string,
  input: MaintenanceRuleAction,
) {
  if (
    !uuidPattern.test(id) ||
    !uuidPattern.test(equipmentId) ||
    !Number.isInteger(input.revision) ||
    input.revision < 0 ||
    input.revision >= 2_147_483_647 ||
    (input.action === "advance" && !uuidPattern.test(input.maintenanceId))
  ) {
    return { outcome: "invalid" as const };
  }
  const settings = input.action === "edit" ? parseRule(input.settings) : null;
  const title = input.action === "edit" ? input.settings.title.trim() : null;
  if (
    input.action === "edit" &&
    (!settings ||
      !title ||
      title.length > 200 ||
      /\p{Cc}/u.test(input.settings.title))
  ) {
    return { outcome: "invalid" as const };
  }
  try {
    return await database.$transaction(async (tx) => {
      const company = await lockOwnedCompany(tx, ownerUserId);
      if (!company) return { outcome: "denied" as const };
      const where = { id, companyId: company.id, equipmentId };
      // Serialize with the reminder scanner before inspecting cycle state.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM equipment_maintenance_rules
        WHERE id = ${id}::uuid AND company_id = ${company.id}::uuid
          AND equipment_id = ${equipmentId}::uuid
        FOR UPDATE
      `;
      if (!locked) return { outcome: "not-found" as const };
      const rule = await tx.equipmentMaintenanceRule.findFirstOrThrow({
        where,
        include: {
          equipment: { select: { status: true } },
          lastMaintenance: { select: { actualEndAt: true } },
        },
      });
      if (rule.archivedAt || rule.equipment.status === "ARCHIVED") {
        return { outcome: "archived" as const };
      }
      if (rule.revision !== input.revision) {
        return { outcome: "conflict" as const };
      }
      const data: Prisma.EquipmentMaintenanceRuleUncheckedUpdateInput = {
        revision: { increment: 1 },
      };
      if (input.action === "archive") {
        data.archivedAt = new Date();
      } else if (input.action === "edit") {
        // Changing the unit requires a new rule: prior cycle history keeps
        // its original meaning and meter/date interpretation.
        if (!settings || !title || settings.unit !== rule.unit) {
          return { outcome: "invalid" as const };
        }
        const unchanged =
          title === rule.title &&
          rule.interval.eq(settings.interval) &&
          rule.warning.eq(settings.warning) &&
          (rule.dueDate?.toISOString() ?? null) ===
            (settings.dueDate?.toISOString() ?? null) &&
          (rule.dueValue?.toFixed(2) ?? null) ===
            (settings.dueValue === null
              ? null
              : new Prisma.Decimal(settings.dueValue).toFixed(2));
        if (unchanged) {
          return {
            outcome: "saved" as const,
            id: rule.id,
            revision: rule.revision,
            cycle: rule.cycle,
          };
        }
        data.title = title;
        data.interval = settings.interval;
        data.warning = settings.warning;
        data.dueDate = settings.dueDate;
        data.dueValue = settings.dueValue;
        // A new revision supersedes pending notifications for the old
        // settings. Re-evaluate the edited rule without advancing its cycle.
        data.warnedAt = null;
        data.notifiedDueAt = null;
        data.nextCheckAt = new Date();
      } else if (input.action === "advance") {
        const work = await tx.equipmentMaintenance.findFirst({
          where: {
            id: input.maintenanceId,
            companyId: company.id,
            equipmentId,
            kind: "SERVICE",
            status: "COMPLETED",
          },
          include: { meterReadings: true },
        });
        if (!work?.actualEndAt) return { outcome: "invalid" as const };
        if (
          rule.lastMaintenance?.actualEndAt &&
          work.actualEndAt <= rule.lastMaintenance.actualEndAt
        ) {
          return { outcome: "conflict" as const };
        }
        if (rule.unit === "DAYS" || rule.unit === "MONTHS") {
          const day = maintenanceLocalDate(work.actualEndAt, rule.timeZone);
          const due = day
            ? nextMaintenanceDate(
                day.toISOString().slice(0, 10),
                rule.unit,
                rule.interval.toNumber(),
              )
            : null;
          if (!due) return { outcome: "invalid" as const };
          data.dueDate = dateOnly(due);
        } else {
          const reading = work.meterReadings[0];
          const value =
            rule.unit === "ODOMETER"
              ? reading?.odometerKm
              : reading?.engineHours;
          if (value == null) return { outcome: "invalid" as const };
          const due = value.plus(rule.interval).toFixed(2);
          if (!decimalPattern.test(due)) return { outcome: "invalid" as const };
          data.dueValue = due;
        }
        data.lastMaintenanceId = work.id;
        data.cycle = { increment: 1 };
        data.warnedAt = null;
        data.notifiedDueAt = null;
        data.nextCheckAt = new Date();
      } else {
        return { outcome: "invalid" as const };
      }
      const updated = await tx.equipmentMaintenanceRule.update({
        where,
        data,
        select: { id: true, revision: true, cycle: true },
      });
      await appendOutboxEvent(tx, {
        eventType:
          input.action === "archive"
            ? "maintenance.rule.archived.v1"
            : input.action === "edit"
              ? "maintenance.rule.edited.v1"
              : "maintenance.rule.advanced.v1",
        aggregateId: id,
        payload: {
          companyId: company.id,
          equipmentId,
          actorUserId: ownerUserId,
          revision: updated.revision,
          cycle: updated.cycle,
          ...(input.action === "advance"
            ? { maintenanceId: input.maintenanceId }
            : {}),
        },
      });
      return { outcome: "saved" as const, ...updated };
    });
  } catch (error) {
    if (conflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

export async function listOwnedMaintenanceRules(
  database: DatabaseClient,
  ownerUserId: string,
  equipmentId: string,
  offset = 0,
) {
  if (
    !uuidPattern.test(equipmentId) ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 10_000
  ) {
    return { outcome: "invalid" as const };
  }
  const equipment = await database.companyEquipment.findFirst({
    where: {
      id: equipmentId,
      company: {
        ownerUserId,
        status: "ACTIVE",
        owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
      },
    },
    select: {
      maintenanceRules: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 51,
        skip: offset,
      },
    },
  });
  if (!equipment) return { outcome: "not-found" as const };
  return {
    outcome: "found" as const,
    items: equipment.maintenanceRules.slice(0, 50).map((rule) => ({
      id: rule.id,
      title: rule.title,
      unit: rule.unit,
      interval: rule.interval.toFixed(2),
      warning: rule.warning.toFixed(2),
      dueDate: rule.dueDate?.toISOString().slice(0, 10) ?? null,
      dueValue: rule.dueValue?.toFixed(2) ?? null,
      revision: rule.revision,
      cycle: rule.cycle,
      archivedAt: rule.archivedAt?.toISOString() ?? null,
      lastMaintenanceId: rule.lastMaintenanceId,
    })),
    hasMore: equipment.maintenanceRules.length > 50,
  };
}
