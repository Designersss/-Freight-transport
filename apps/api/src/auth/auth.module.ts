import {
  type AuthConfig,
  type AuthHttpRuntime,
  type CompanyDirectory,
  createAuthHttpRuntime,
  type DocumentDirectory,
  type EquipmentDirectory,
  type FleetDirectory,
  type GeographyReader,
  type OrderAttachmentDirectory,
  type OrderDirectory,
  type StorageConfig,
} from "@freight/auth/runtime";
import {
  type DynamicModule,
  Module,
  type OnModuleDestroy,
} from "@nestjs/common";

import { DatabaseService } from "../database/database.service.js";

export class AuthService implements OnModuleDestroy {
  private readonly runtime: AuthHttpRuntime;

  constructor(
    config: AuthConfig,
    databaseUrl: string,
    storage?: StorageConfig,
    geography?: GeographyReader,
    equipment?: EquipmentDirectory,
    company?: CompanyDirectory,
    fleet?: FleetDirectory,
    documents?: DocumentDirectory,
    orders?: OrderDirectory,
    attachments?: OrderAttachmentDirectory,
  ) {
    this.runtime = createAuthHttpRuntime(
      config,
      databaseUrl,
      storage,
      geography,
      equipment,
      company,
      fleet,
      documents,
      orders,
      attachments,
    );
  }

  handle(request: Request): Promise<Response> {
    return this.runtime.handle(request);
  }

  handleTelegramBotCommand(payload: unknown): Promise<Response> {
    return this.runtime.handleTelegramBotCommand(payload);
  }

  checkReadiness(): Promise<void> {
    return this.runtime.checkReadiness();
  }

  async onModuleDestroy(): Promise<void> {
    await this.runtime.close();
  }
}

@Module({})
export class AuthModule {
  static register(
    config: AuthConfig,
    databaseUrl: string,
    databaseModule: DynamicModule,
    storage?: StorageConfig,
  ): DynamicModule {
    return {
      module: AuthModule,
      imports: [databaseModule],
      providers: [
        {
          provide: AuthService,
          inject: [DatabaseService],
          useFactory: (database: DatabaseService) =>
            new AuthService(
              config,
              databaseUrl,
              storage,
              database,
              database,
              database,
              database,
              database,
              database,
              database,
            ),
        },
      ],
      exports: [AuthService],
    };
  }
}
