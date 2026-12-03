import {
  type FleetActor,
  type FleetCommand,
  fleetCommandAllowed,
} from "@freight/auth/contracts";
import {
  acceptDriverInvitation,
  assignCompanyDriver,
  changeCompanyMaintenance,
  changeMaintenanceRule,
  createCompanyEquipment,
  createCompanyMaintenance,
  createDriverInvitation,
  createEquipmentUnavailability,
  createMaintenanceRule,
  type DatabaseClient,
  endCompanyDriverMembership,
  listCalendarEvents,
  listDriverCompanies,
  listOwnedDriverInvitations,
  listOwnedDrivers,
  listOwnedEquipment,
  listOwnedMaintenance,
  listOwnedMaintenanceRules,
  readDriverCompany,
  readOwnedDriver,
  readOwnedDriverAvailability,
  readOwnedEquipment,
  readOwnedEquipmentAvailability,
  readOwnedEquipmentMeters,
  readOwnedMaintenance,
  recordEquipmentMeter,
  releaseEquipmentUnavailability,
  revokeDriverInvitation,
  setCompanyEquipmentStatus,
  setDriverCategoryRate,
  unassignCompanyDriver,
  updateCompanyEquipment,
} from "@freight/database";

export async function executeFleetCommand(
  database: DatabaseClient,
  actor: FleetActor,
  command: FleetCommand,
): Promise<unknown> {
  if (!fleetCommandAllowed(actor, command)) return { outcome: "denied" };
  const user = actor.userId;
  switch (command.action) {
    case "calendar-list":
      return listCalendarEvents(database, user, {
        ...command.scope,
        startAt: command.startAt,
        endAt: command.endAt,
        offset: command.offset,
      });
    case "equipment-availability":
      return readOwnedEquipmentAvailability(
        database,
        user,
        command.equipmentId,
        command,
      );
    case "driver-availability":
      return readOwnedDriverAvailability(
        database,
        user,
        command.driverUserId,
        command,
      );
    case "unavailability-create":
      return createEquipmentUnavailability(
        database,
        user,
        command.equipmentId,
        {
          startAt: command.startAt,
          endAt: command.endAt,
          timeZone: command.timeZone,
          ...(command.reason !== undefined ? { reason: command.reason } : {}),
        },
      );
    case "unavailability-release":
      return releaseEquipmentUnavailability(
        database,
        user,
        command.equipmentId,
        command.id,
      );
    case "maintenance-list":
      return listOwnedMaintenance(
        database,
        user,
        command.equipmentId,
        command.offset,
      );
    case "maintenance-read":
      return readOwnedMaintenance(
        database,
        user,
        command.equipmentId,
        command.id,
      );
    case "maintenance-create": {
      const { description, costRub, ...input } = command.input;
      return createCompanyMaintenance(database, user, command.equipmentId, {
        ...input,
        ...(description !== undefined ? { description } : {}),
        ...(costRub !== undefined ? { costRub } : {}),
      });
    }
    case "maintenance-change": {
      const mutation = command.mutation;
      return changeCompanyMaintenance(
        database,
        user,
        command.equipmentId,
        command.id,
        mutation.action === "complete"
          ? {
              action: mutation.action,
              revision: mutation.revision,
              ...(mutation.costRub !== undefined
                ? { costRub: mutation.costRub }
                : {}),
            }
          : mutation,
      );
    }
    case "maintenance-meters":
      return readOwnedEquipmentMeters(
        database,
        user,
        command.equipmentId,
        command.offset,
      );
    case "maintenance-meter-record": {
      const { odometerKm, engineHours, maintenanceId, ...input } =
        command.input;
      return recordEquipmentMeter(database, user, command.equipmentId, {
        ...input,
        ...(odometerKm !== undefined ? { odometerKm } : {}),
        ...(engineHours !== undefined ? { engineHours } : {}),
        ...(maintenanceId !== undefined ? { maintenanceId } : {}),
      });
    }
    case "maintenance-rule-list":
      return listOwnedMaintenanceRules(
        database,
        user,
        command.equipmentId,
        command.offset,
      );
    case "maintenance-rule-create": {
      const input = command.input;
      if ("dueDate" in input) {
        const { warningDays, ...values } = input;
        return createMaintenanceRule(database, user, command.equipmentId, {
          ...values,
          ...(warningDays !== undefined ? { warningDays } : {}),
        });
      }
      return createMaintenanceRule(database, user, command.equipmentId, input);
    }
    case "maintenance-rule-change": {
      const mutation = command.mutation;
      if (mutation.action === "edit" && "dueDate" in mutation.settings) {
        const { warningDays, ...settings } = mutation.settings;
        return changeMaintenanceRule(
          database,
          user,
          command.equipmentId,
          command.id,
          {
            action: "edit",
            revision: mutation.revision,
            settings: {
              ...settings,
              ...(warningDays !== undefined ? { warningDays } : {}),
            },
          },
        );
      }
      if (mutation.action === "edit") {
        const settings = mutation.settings;
        if ("dueDate" in settings) return { outcome: "invalid" };
        return changeMaintenanceRule(
          database,
          user,
          command.equipmentId,
          command.id,
          { action: "edit", revision: mutation.revision, settings },
        );
      }
      return changeMaintenanceRule(
        database,
        user,
        command.equipmentId,
        command.id,
        mutation,
      );
    }
    case "equipment-list":
      return listOwnedEquipment(
        database,
        user,
        command.offset,
        command.archived,
      );
    case "equipment-read": {
      const equipment = await readOwnedEquipment(
        database,
        user,
        command.equipmentId,
        command.offset,
      );
      return equipment
        ? { outcome: "found", equipment }
        : { outcome: "not-found" };
    }
    case "equipment-create": {
      const result = await createCompanyEquipment(database, user, command);
      return result.outcome === "saved"
        ? { outcome: "saved", equipmentId: result.equipment.id }
        : result;
    }
    case "equipment-update":
      return updateCompanyEquipment(
        database,
        user,
        command.equipmentId,
        command,
      );
    case "equipment-status":
      return setCompanyEquipmentStatus(
        database,
        user,
        command.equipmentId,
        command.status,
      );
    case "driver-list":
      return listOwnedDrivers(database, user, command.offset, command.ended);
    case "driver-read": {
      const driver = await readOwnedDriver(
        database,
        user,
        command.driverUserId,
      );
      return driver ? { outcome: "found", driver } : { outcome: "not-found" };
    }
    case "driver-end":
      return endCompanyDriverMembership(database, user, command.driverUserId);
    case "driver-assign":
      return assignCompanyDriver(
        database,
        user,
        command.driverUserId,
        command.equipmentId,
      );
    case "driver-unassign":
      return unassignCompanyDriver(
        database,
        user,
        command.driverUserId,
        command.equipmentId,
      );
    case "driver-rate":
      return setDriverCategoryRate(
        database,
        user,
        command.driverUserId,
        command.categoryId,
        command.hourlyRate,
      );
    case "invitation-list":
      return listOwnedDriverInvitations(database, user, command.offset);
    case "invitation-create":
      return createDriverInvitation(database, user);
    case "invitation-revoke":
      return revokeDriverInvitation(database, user, command.invitationId);
    case "invitation-accept":
      return acceptDriverInvitation(database, user, command.token);
    case "my-companies":
      return listDriverCompanies(database, user, command.offset);
    case "my-company": {
      const driver = await readDriverCompany(database, user, command.companyId);
      return driver ? { outcome: "found", driver } : { outcome: "not-found" };
    }
  }
}
