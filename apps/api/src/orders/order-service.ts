import {
  type OrderCommand,
  orderCommandAllowed,
} from "@freight/auth/contracts";
import {
  changeServiceOrderArchive,
  changeServiceOrderLabel,
  changeServiceOrderNote,
  changeServiceOrderSeries,
  changeServiceOrderTemplate,
  createServiceOrderDraft,
  createServiceOrderFromTemplate,
  createServiceOrderNote,
  createServiceOrderSeries,
  createServiceOrderTemplate,
  type DatabaseClient,
  duplicateServiceOrder,
  listServiceOrderCategories,
  listServiceOrderHistory,
  listServiceOrderLabels,
  listServiceOrderNotes,
  listServiceOrderOccurrences,
  listServiceOrderSeries,
  listServiceOrders,
  listServiceOrderTemplates,
  type OrderTariff,
  previewServiceOrderSeriesTemplate,
  quoteServiceOrder,
  readServiceOrder,
  readServiceOrderDraft,
  saveServiceOrder,
  saveServiceOrderDraft,
  setServiceOrderLabel,
} from "@freight/database";

type SaveInput = Extract<OrderCommand, { action: "save" }>["input"];
type PositionInput = SaveInput["lines"][number];
type TariffInput = PositionInput["tariff"];

function toPosition({ categoryId, quantity, period, tariff }: PositionInput) {
  return { categoryId, quantity, period, tariff: toTariff(tariff) };
}

function toTariff(tariff: TariffInput): OrderTariff {
  const amounts = {
    rateRub: tariff.rateRub,
    ...(tariff.deliveryRub === undefined
      ? {}
      : { deliveryRub: tariff.deliveryRub }),
    ...(tariff.idleHourlyRub === undefined
      ? {}
      : { idleHourlyRub: tariff.idleHourlyRub }),
    ...(tariff.overtimeHourlyRub === undefined
      ? {}
      : { overtimeHourlyRub: tariff.overtimeHourlyRub }),
  };
  switch (tariff.unit) {
    case "HOUR":
    case "DAY":
      return {
        ...amounts,
        unit: tariff.unit,
        ...(tariff.minimumMinutes === undefined
          ? {}
          : { minimumMinutes: tariff.minimumMinutes }),
      };
    case "SHIFT":
      return {
        ...amounts,
        unit: tariff.unit,
        ...(tariff.minimumMinutes === undefined
          ? {}
          : { minimumMinutes: tariff.minimumMinutes }),
        ...(tariff.shiftMinutes === undefined
          ? {}
          : { shiftMinutes: tariff.shiftMinutes }),
      };
    case "TRIP":
      return {
        ...amounts,
        unit: tariff.unit,
        tripsPerUnit: tariff.tripsPerUnit,
      };
    case "FIXED":
      return { ...amounts, unit: tariff.unit };
  }
}

export async function executeOrderCommand(
  database: DatabaseClient,
  actor: { userId: string; role: string },
  command: OrderCommand,
): Promise<unknown> {
  if (!orderCommandAllowed(actor, command)) return { outcome: "denied" };
  const user = actor.userId;
  switch (command.action) {
    case "list":
      return listServiceOrders(database, user, {
        offset: command.offset,
        ...(command.archived === undefined
          ? {}
          : { archived: command.archived }),
        ...(command.status === undefined ? {} : { status: command.status }),
        ...(command.labelId === undefined ? {} : { labelId: command.labelId }),
      });
    case "read":
      return readServiceOrder(database, user, command.id);
    case "archive-set":
      return changeServiceOrderArchive(database, user, {
        id: command.id,
        revision: command.revision,
        archived: command.archived,
      });
    case "labels":
      return listServiceOrderLabels(database, user, command.id);
    case "label-create":
      return changeServiceOrderLabel(database, user, {
        action: "create",
        name: command.name,
        color: command.color,
      });
    case "label-edit":
      return changeServiceOrderLabel(database, user, {
        action: "edit",
        labelId: command.labelId,
        expected: {
          name: command.expectedName,
          color: command.expectedColor,
        },
        name: command.name,
        color: command.color,
      });
    case "label-delete":
      return changeServiceOrderLabel(database, user, {
        action: "delete",
        labelId: command.labelId,
        expected: {
          name: command.expectedName,
          color: command.expectedColor,
        },
      });
    case "label-set":
      return setServiceOrderLabel(database, user, {
        orderId: command.id,
        labelId: command.labelId,
        assigned: command.assigned,
      });
    case "history":
      return listServiceOrderHistory(
        database,
        user,
        command.id,
        command.beforeRevision,
      );
    case "notes":
      return listServiceOrderNotes(
        database,
        user,
        command.id,
        command.beforeId,
      );
    case "note-create":
      return createServiceOrderNote(database, user, {
        orderId: command.id,
        requestId: command.requestId,
        body: command.body,
      });
    case "note-edit":
      return changeServiceOrderNote(database, user, {
        action: "edit",
        orderId: command.id,
        noteId: command.noteId,
        revision: command.revision,
        body: command.body,
      });
    case "note-delete":
      return changeServiceOrderNote(database, user, {
        action: "delete",
        orderId: command.id,
        noteId: command.noteId,
        revision: command.revision,
      });
    case "categories":
      return listServiceOrderCategories(
        database,
        user,
        command.regionId,
        command.offset,
      );
    case "quote":
      return quoteServiceOrder({
        sharedSchedule: command.input.sharedSchedule,
        lines: command.input.lines.map(toPosition),
      });
    case "create-draft":
      return createServiceOrderDraft(database, user, command.requestId);
    case "duplicate":
      return duplicateServiceOrder(database, user, {
        id: command.id,
        revision: command.revision,
        requestId: command.requestId,
      });
    case "templates":
      return listServiceOrderTemplates(database, user, command.offset);
    case "template-create":
      return createServiceOrderTemplate(database, user, command);
    case "template-rename":
      return changeServiceOrderTemplate(database, user, {
        ...command,
        action: "rename",
      });
    case "template-archive":
      return changeServiceOrderTemplate(database, user, {
        ...command,
        action: "archive",
      });
    case "template-use":
      return createServiceOrderFromTemplate(database, user, command);
    case "series-template":
      return previewServiceOrderSeriesTemplate(database, user, command.id);
    case "series-list":
      return listServiceOrderSeries(database, user, command.offset);
    case "series-occurrences":
      return listServiceOrderOccurrences(
        database,
        user,
        command.id,
        command.offset,
      );
    case "series-create":
      return createServiceOrderSeries(database, user, {
        ...command.settings,
        requestId: command.requestId,
        templateId: command.templateId,
        templateRevision: command.templateRevision,
      });
    case "series-change":
      return changeServiceOrderSeries(database, user, {
        ...command.change,
        id: command.id,
        revision: command.revision,
      });
    case "read-draft":
      return readServiceOrderDraft(database, user, command.id);
    case "save-draft":
      return saveServiceOrderDraft(database, user, {
        id: command.id,
        revision: command.revision,
        snapshot: command.snapshot,
      });
    case "save": {
      const input = command.input;
      const contacts =
        input.source === "COMPANY"
          ? {
              ...(input.contactName === undefined
                ? {}
                : { contactName: input.contactName }),
              ...(input.contactPhone === undefined
                ? {}
                : { contactPhone: input.contactPhone }),
              ...(input.contactComment === undefined
                ? {}
                : { contactComment: input.contactComment }),
            }
          : {};
      return saveServiceOrder(database, user, {
        id: input.id,
        source: input.source,
        revision: input.revision,
        submit: input.submit,
        regionId: input.regionId,
        address: input.address,
        sharedSchedule: input.sharedSchedule,
        ...contacts,
        lines: input.lines.map(toPosition),
      });
    }
  }
}
