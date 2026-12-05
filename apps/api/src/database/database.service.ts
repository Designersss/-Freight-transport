import type {
  DocumentReservationInput,
  DocumentSubject,
  FleetActor,
  FleetCommand,
  OrderAttachmentReservationInput,
  OrderCommand,
} from "@freight/auth/contracts";
import {
  archiveCompanyDocument,
  createDatabaseClient,
  createEquipmentCategory,
  type DatabaseClient,
  listCompanyDocuments,
  listEquipmentCategories,
  listServiceOrderAttachments,
  publishCompanyDocument,
  publishServiceOrderAttachment,
  readCompanyDocumentFile,
  readOwnedCompany,
  readServiceOrderAttachmentFile,
  removeServiceOrderAttachment,
  renameEquipmentCategory,
  reserveCompanyDocument,
  reserveServiceOrderAttachment,
  searchActiveLocalities,
  searchActiveRegions,
  setEquipmentCategoryActive,
  updateOwnedCompany,
} from "@freight/database";
import type { OnModuleDestroy } from "@nestjs/common";
import { executeFleetCommand } from "../equipment/fleet-service.js";
import { executeOrderCommand } from "../orders/order-service.js";

export class DatabaseService implements OnModuleDestroy {
  private readonly client: DatabaseClient;

  constructor(databaseUrl: string) {
    this.client = createDatabaseClient(databaseUrl);
  }

  searchRegions(query: string, offset: number) {
    return searchActiveRegions(this.client, query, offset);
  }

  searchLocalities(regionId: string, query: string, offset: number) {
    return searchActiveLocalities(this.client, regionId, query, offset);
  }

  listCategories(activeOnly: boolean, query: string, offset: number) {
    return listEquipmentCategories(this.client, activeOnly, query, offset);
  }

  createCategory(names: { nameRu: string; nameEn: string }) {
    return createEquipmentCategory(this.client, names);
  }

  renameCategory(id: string, names: { nameRu: string; nameEn: string }) {
    return renameEquipmentCategory(this.client, id, names);
  }

  setCategoryActive(id: string, active: boolean) {
    return setEquipmentCategoryActive(this.client, id, active);
  }

  readCompany(ownerUserId: string) {
    return readOwnedCompany(this.client, ownerUserId);
  }

  updateCompany(
    ownerUserId: string,
    input: { name: string; regionIds: string[] },
  ) {
    return updateOwnedCompany(this.client, ownerUserId, input);
  }

  executeOrder(actor: { userId: string; role: string }, command: OrderCommand) {
    return executeOrderCommand(this.client, actor, command);
  }

  executeFleet(actor: FleetActor, command: FleetCommand) {
    return executeFleetCommand(this.client, actor, command);
  }

  listDocuments(
    actorUserId: string,
    companyId: string,
    subject: DocumentSubject,
    offset: number,
  ) {
    return listCompanyDocuments(
      this.client,
      actorUserId,
      companyId,
      subject,
      offset,
    );
  }

  readDocumentFile(actorUserId: string, id: string) {
    return readCompanyDocumentFile(this.client, actorUserId, id);
  }

  reserveDocument(ownerUserId: string, input: DocumentReservationInput) {
    const { metadata } = input;
    if (metadata.kind === "DOCUMENT") {
      const { expiresOn, ...rest } = metadata;
      return reserveCompanyDocument(this.client, ownerUserId, {
        ...input,
        metadata: {
          ...rest,
          ...(expiresOn === undefined ? {} : { expiresOn }),
        },
      });
    }
    return reserveCompanyDocument(this.client, ownerUserId, {
      ...input,
      metadata,
    });
  }

  publishDocument(
    ownerUserId: string,
    subject: DocumentSubject,
    stored: {
      id: string;
      storageKey: string;
      contentType: string;
      byteSize: number;
    },
    replacesId?: string,
  ) {
    return publishCompanyDocument(
      this.client,
      ownerUserId,
      subject,
      stored,
      replacesId,
    );
  }

  archiveDocument(ownerUserId: string, subject: DocumentSubject, id: string) {
    return archiveCompanyDocument(this.client, ownerUserId, subject, id);
  }

  listAttachments(actorUserId: string, orderId: string) {
    return listServiceOrderAttachments(this.client, actorUserId, orderId);
  }

  readAttachmentFile(actorUserId: string, orderId: string, id: string) {
    return readServiceOrderAttachmentFile(
      this.client,
      actorUserId,
      orderId,
      id,
    );
  }

  reserveAttachment(
    actorUserId: string,
    input: OrderAttachmentReservationInput,
  ) {
    return reserveServiceOrderAttachment(this.client, actorUserId, input);
  }

  publishAttachment(
    actorUserId: string,
    input: {
      orderId: string;
      id: string;
      storageKey: string;
      contentType: string;
      byteSize: number;
    },
  ) {
    return publishServiceOrderAttachment(this.client, actorUserId, input);
  }

  removeAttachment(actorUserId: string, orderId: string, id: string) {
    return removeServiceOrderAttachment(this.client, actorUserId, orderId, id);
  }

  async checkReadiness(): Promise<void> {
    // Resolve every foundation column without reading business records.
    await this.client.$queryRaw`
      SELECT e.id, e.event_type, e.aggregate_id, e.payload, e.created_at,
             e.processed_at, e.attempts, p.event_id, p.published_at,
             s.user_id, s.last_sequence, i.user_id, i.sequence
      FROM outbox_events e
      CROSS JOIN event_publications p
      CROSS JOIN user_event_streams s
      CROSS JOIN user_event_invalidations i
      LIMIT 0
    `;
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }
}
