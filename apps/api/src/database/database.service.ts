import type { FleetActor, FleetCommand } from "@freight/auth/contracts";
import {
  createDatabaseClient,
  createEquipmentCategory,
  type DatabaseClient,
  listEquipmentCategories,
  readOwnedCompany,
  renameEquipmentCategory,
  searchActiveLocalities,
  searchActiveRegions,
  setEquipmentCategoryActive,
  updateOwnedCompany,
} from "@freight/database";
import type { OnModuleDestroy } from "@nestjs/common";
import { executeFleetCommand } from "../equipment/fleet-service.js";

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

  executeFleet(actor: FleetActor, command: FleetCommand) {
    return executeFleetCommand(this.client, actor, command);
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
