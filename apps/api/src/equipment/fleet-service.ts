import {
  type FleetActor,
  type FleetCommand,
  fleetCommandAllowed,
} from "@freight/auth/contracts";
import {
  acceptDriverInvitation,
  assignCompanyDriver,
  createCompanyEquipment,
  createDriverInvitation,
  createEquipmentUnavailability,
  type DatabaseClient,
  endCompanyDriverMembership,
  listCalendarEvents,
  listDriverCompanies,
  listOwnedDriverInvitations,
  listOwnedDrivers,
  listOwnedEquipment,
  readDriverCompany,
  readOwnedDriver,
  readOwnedDriverAvailability,
  readOwnedEquipment,
  readOwnedEquipmentAvailability,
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
