import {
  claimOrderAttachmentCleanup,
  completeOrderAttachmentCleanup,
  type DatabaseClient,
  deferOrderAttachmentCleanup,
} from "@freight/database";
import type { PrivateStorage } from "@freight/storage";
import type { PgBoss } from "pg-boss";
import type { Logger } from "pino";

const QUEUE = "order-attachment-cleanup";
const BATCH_SIZE = 4;

export async function registerOrderAttachmentCleanup(
  boss: PgBoss,
  database: DatabaseClient,
  storage: PrivateStorage,
  logger: Logger,
): Promise<void> {
  await boss.createQueue(QUEUE, {
    retryLimit: 5,
    retryDelay: 5,
    retryBackoff: true,
    expireInSeconds: 120,
  });
  await boss.work(QUEUE, { pollingIntervalSeconds: 1 }, async () => {
    const claims = await claimOrderAttachmentCleanup(database, BATCH_SIZE);
    let deleted = 0;
    let failed = 0;
    for (const claim of claims) {
      try {
        await storage.delete(claim.key);
      } catch {
        await deferOrderAttachmentCleanup(database, claim);
        failed += 1;
        continue;
      }
      if (await completeOrderAttachmentCleanup(database, claim)) deleted += 1;
    }
    if (failed > 0) {
      logger.warn({ failed }, "Order attachment cleanup deferred");
    }
    logger.debug({ deleted, failed }, "Order attachment cleanup completed");
  });
  await boss.schedule(QUEUE, "* * * * *", {});
  await boss.send(QUEUE, {});
}
