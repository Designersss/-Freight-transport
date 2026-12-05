import { type Prisma, PrismaClient } from "../generated/client/index.js";

export type DatabaseClient = PrismaClient;
export type DatabaseTransaction = Prisma.TransactionClient;
export type OutboxPayload = Prisma.InputJsonValue;

export function createDatabaseClient(databaseUrl: string): DatabaseClient {
  return new PrismaClient({ datasourceUrl: databaseUrl });
}

export {
  type CalendarIntervalInput,
  parseCalendarInterval,
} from "./calendar-interval.js";
export {
  type CalendarPair,
  intervalsOverlap,
  type PairShift,
  solveCalendarPairs,
} from "./calendar-pairs.js";
export { type CalendarReadInput, listCalendarEvents } from "./calendar-read.js";
export { readOwnedCompany, updateOwnedCompany } from "./companies.js";
export {
  archiveCompanyDocument,
  type DocumentSubject,
  listCompanyDocuments,
  publishCompanyDocument,
  type ReserveDocumentInput,
  readCompanyDocumentFile,
  reserveCompanyDocument,
} from "./company-documents.js";
export {
  assignCompanyDriver,
  createCompanyEquipment,
  endCompanyDriverMembership,
  setCompanyEquipmentStatus,
  setDriverCategoryRate,
  unassignCompanyDriver,
  updateCompanyEquipment,
} from "./company-fleet.js";
export {
  listDriverCompanies,
  listOwnedDriverInvitations,
  listOwnedDrivers,
  listOwnedEquipment,
  readDriverCompany,
  readOwnedDriver,
  readOwnedEquipment,
} from "./company-fleet-read.js";
export {
  claimDocumentCleanup,
  completeDocumentCleanup,
  type DocumentCleanupClaim,
  deferDocumentCleanup,
} from "./document-cleanup.js";
export { scanDocumentExpiryReminders } from "./document-expiry-reminders.js";
export {
  type CalendarPlaceInput,
  findOwnedCalendarPairs,
  readOwnedDriverAvailability,
} from "./driver-calendar.js";
export {
  acceptDriverInvitation,
  createDriverInvitation,
  revokeDriverInvitation,
} from "./driver-invitations.js";
export {
  createEquipmentUnavailability,
  readOwnedEquipmentAvailability,
  releaseEquipmentUnavailability,
} from "./equipment-calendar.js";
export {
  createEquipmentCategory,
  listEquipmentCategories,
  renameEquipmentCategory,
  setEquipmentCategoryActive,
} from "./equipment-categories.js";
export {
  type CreateMaintenanceInput,
  changeCompanyMaintenance,
  createCompanyMaintenance,
  type MaintenanceAction,
} from "./equipment-maintenance.js";
export {
  type RecordEquipmentMeterInput,
  readOwnedEquipmentMeters,
  recordEquipmentMeter,
} from "./equipment-meters.js";
export { searchActiveLocalities, searchActiveRegions } from "./geography.js";
export {
  listOwnedMaintenance,
  readOwnedMaintenance,
} from "./maintenance-read.js";
export {
  evaluateMaintenanceReminder,
  type MaintenanceReminderInput,
} from "./maintenance-reminder.js";
export { scanMaintenanceReminders } from "./maintenance-reminder-scan.js";
export {
  type CreateMaintenanceRuleInput,
  changeMaintenanceRule,
  createMaintenanceRule,
  listOwnedMaintenanceRules,
  type MaintenanceRuleAction,
  nextMaintenanceDate,
} from "./maintenance-rules.js";
export {
  claimOrderAttachmentCleanup,
  completeOrderAttachmentCleanup,
  deferOrderAttachmentCleanup,
  type OrderAttachmentCleanupClaim,
} from "./order-attachment-cleanup.js";
export { prepareOrderOccurrence } from "./order-occurrence.js";
export {
  calculateOrderPlan,
  type OrderPlanLine,
  type OrderTariff,
} from "./order-pricing.js";
export {
  evaluateOrderSeriesOccurrence,
  nextOrderSeriesDate,
  type OrderSeriesSchedule,
  orderSeriesCheckAt,
  orderSeriesDueDate,
  prepareOrderSeriesSnapshot,
} from "./order-series-schedule.js";
export { appendOutboxEvent, relayOutboxBatch } from "./outbox.js";
export {
  claimProfilePhotoCleanup,
  completeProfilePhotoCleanup,
  deferProfilePhotoCleanup,
  type ProfilePhotoCleanupClaim,
} from "./profile-photo-cleanup.js";
export {
  type ProfilePhotoInventoryEntry,
  recordProfilePhotoInventory,
} from "./profile-photo-scan.js";
export { deleteExpiredRegistrationProofs } from "./registration-proof-cleanup.js";
export {
  type OrderDraftPeriod,
  type OrderDraftPosition,
  type OrderDraftSnapshot,
  validOrderDraftSnapshot,
} from "./service-order-draft.js";
export {
  listServiceOrderAttachments,
  listServiceOrderCategories,
  listServiceOrderHistory,
  listServiceOrderLabels,
  listServiceOrderNotes,
  listServiceOrders,
  readServiceOrder,
  readServiceOrderAttachmentFile,
  readServiceOrderDraft,
  type ServiceOrderListInput,
} from "./service-order-read.js";
export {
  type ChangeOrderSeriesInput,
  type CreateOrderSeriesInput,
  changeServiceOrderSeries,
  createServiceOrderSeries,
  listServiceOrderOccurrences,
  listServiceOrderSeries,
  type OrderSeriesSettings,
  previewServiceOrderSeriesTemplate,
  processServiceOrderSeries,
  scanServiceOrderSeries,
} from "./service-order-series.js";
export {
  changeServiceOrderArchive,
  changeServiceOrderLabel,
  changeServiceOrderNote,
  changeServiceOrderTemplate,
  createServiceOrderDraft,
  createServiceOrderFromTemplate,
  createServiceOrderNote,
  createServiceOrderTemplate,
  duplicateServiceOrder,
  listServiceOrderTemplates,
  publishServiceOrderAttachment,
  quoteServiceOrder,
  removeServiceOrderAttachment,
  reserveServiceOrderAttachment,
  type SaveServiceOrderInput,
  type ServiceOrderPositionInput,
  saveServiceOrder,
  saveServiceOrderDraft,
  setServiceOrderLabel,
} from "./service-orders.js";
export {
  appendUserInvalidation,
  getUserEventHead,
  readUserInvalidations,
} from "./user-events.js";
