import { type DatabaseClient, scanServiceOrderSeries } from "@freight/database";
import type { PgBoss } from "pg-boss";
import type { Logger } from "pino";

const QUEUE = "order-series";
const BATCH_SIZE = 10;
const MAX_BATCHES = 5;

export async function registerOrderSeries(
  boss: PgBoss,
  database: DatabaseClient,
  logger: Logger,
): Promise<void> {
  await boss.createQueue(QUEUE, {
    retryLimit: 5,
    retryDelay: 5,
    retryBackoff: true,
    expireInSeconds: 120,
  });
  await boss.work(QUEUE, { pollingIntervalSeconds: 1 }, async () => {
    let checked = 0;
    let processed = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const result = await scanServiceOrderSeries(database, BATCH_SIZE);
      checked += result.checked;
      processed += result.processed;
      if (result.checked < BATCH_SIZE) break;
    }
    logger.debug({ checked, processed }, "Order series scan completed");
  });
  await boss.schedule(QUEUE, "* * * * *", {});
  await boss.send(QUEUE, {});
}
