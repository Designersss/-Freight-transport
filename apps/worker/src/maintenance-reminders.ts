import {
  type DatabaseClient,
  scanMaintenanceReminders,
} from "@freight/database";
import type { PgBoss } from "pg-boss";
import type { Logger } from "pino";

const QUEUE = "maintenance-reminders";
const BATCH_SIZE = 25;
const MAX_BATCHES = 10;

export async function registerMaintenanceReminders(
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
    let emitted = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const result = await scanMaintenanceReminders(database, BATCH_SIZE);
      checked += result.checked;
      emitted += result.emitted;
      if (result.checked < BATCH_SIZE) break;
    }
    logger.debug({ checked, emitted }, "Maintenance reminder scan completed");
  });
  await boss.schedule(QUEUE, "* * * * *", {});
  await boss.send(QUEUE, {});
}
