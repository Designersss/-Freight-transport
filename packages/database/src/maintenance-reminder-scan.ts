import type { DatabaseClient } from "./index.js";
import { evaluateMaintenanceReminder } from "./maintenance-reminder.js";
import { maintenanceLocalDate } from "./maintenance-rules.js";
import { appendOutboxEvent } from "./outbox.js";

const checkIntervalMs = 15 * 60_000;

export async function scanMaintenanceReminders(
  database: DatabaseClient,
  limit = 25,
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Invalid maintenance reminder batch size");
  }
  return database.$transaction(async (tx) => {
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`
      SELECT clock_timestamp() AS now
    `;
    if (!clock) throw new Error("Missing database clock");
    const now = clock.now;
    // Lock only rules, not joined profiles or companies. Rule edits lock
    // company first, then rule; the scanner never acquires the company lock.
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM equipment_maintenance_rules r
      JOIN company_equipment e
        ON e.company_id = r.company_id AND e.id = r.equipment_id
      JOIN companies c ON c.id = r.company_id
      JOIN user_profiles p ON p.user_id = c.owner_user_id
      WHERE r.archived_at IS NULL AND r.notified_due_at IS NULL
        AND r.next_check_at <= ${now}
        AND e.status <> 'ARCHIVED' AND c.status = 'ACTIVE'
        AND p.role = 'COMPANY_OWNER' AND p.status = 'ACTIVE'
      ORDER BY r.next_check_at, r.id
      LIMIT ${limit}
      FOR UPDATE OF r SKIP LOCKED
    `;
    let emitted = 0;
    for (const { id } of rows) {
      const rule = await tx.equipmentMaintenanceRule.findUniqueOrThrow({
        where: { id },
        include: {
          equipment: {
            select: {
              status: true,
              company: {
                select: {
                  status: true,
                  ownerUserId: true,
                  owner: { select: { role: true, status: true } },
                },
              },
            },
          },
        },
      });
      const { equipment } = rule;
      const { company } = equipment;
      if (
        rule.archivedAt ||
        rule.notifiedDueAt ||
        equipment.status === "ARCHIVED" ||
        company.status !== "ACTIVE" ||
        company.owner.role !== "COMPANY_OWNER" ||
        company.owner.status !== "ACTIVE"
      ) {
        continue;
      }
      let evaluation: ReturnType<typeof evaluateMaintenanceReminder>;
      if (rule.unit === "DAYS" || rule.unit === "MONTHS") {
        const today = maintenanceLocalDate(now, rule.timeZone);
        if (!today || !rule.dueDate) {
          throw new Error("Invalid stored maintenance date");
        }
        evaluation = evaluateMaintenanceReminder({
          kind: "date",
          dueDate: rule.dueDate.toISOString().slice(0, 10),
          today: today.toISOString().slice(0, 10),
          warningDays: rule.warning.toNumber(),
        });
      } else {
        const isOdometer = rule.unit === "ODOMETER";
        const reading = await tx.equipmentMeterReading.findFirst({
          where: {
            companyId: rule.companyId,
            equipmentId: rule.equipmentId,
            measuredAt: { lte: now },
            ...(isOdometer
              ? { odometerKm: { not: null } }
              : { engineHours: { not: null } }),
          },
          orderBy: [
            { measuredAt: "desc" },
            { createdAt: "desc" },
            { id: "desc" },
          ],
          select: { odometerKm: true, engineHours: true },
        });
        if (!rule.dueValue) throw new Error("Missing maintenance threshold");
        evaluation = evaluateMaintenanceReminder({
          kind: isOdometer ? "odometer" : "engineHours",
          dueValue: rule.dueValue.toFixed(2),
          warningValue: rule.warning.toFixed(2),
          currentValue:
            (isOdometer
              ? reading?.odometerKm
              : reading?.engineHours
            )?.toFixed(2) ?? null,
        });
      }
      if (evaluation.outcome === "invalid") {
        throw new Error("Invalid stored maintenance threshold");
      }
      const status =
        evaluation.outcome === "evaluated" ? evaluation.status : null;
      const due = status === "due";
      const upcoming = status === "upcoming" && !rule.warnedAt;
      if (due || upcoming) {
        await appendOutboxEvent(tx, {
          eventType: due
            ? "maintenance.reminder.due.v1"
            : "maintenance.reminder.upcoming.v1",
          aggregateId: rule.id,
          payload: {
            companyId: rule.companyId,
            equipmentId: rule.equipmentId,
            recipientUserId: company.ownerUserId,
            cycle: rule.cycle,
            revision: rule.revision,
            unit: rule.unit,
          },
        });
        emitted++;
      }
      await tx.equipmentMaintenanceRule.update({
        where: { id: rule.id },
        data: {
          nextCheckAt: new Date(+now + checkIntervalMs),
          ...(due ? { notifiedDueAt: now } : {}),
          ...(upcoming ? { warnedAt: now } : {}),
        },
      });
    }
    return { checked: rows.length, emitted };
  });
}
