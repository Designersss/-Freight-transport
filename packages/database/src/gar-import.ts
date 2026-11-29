import { parseGarSnapshot } from "./gar-snapshot.js";
import type { DatabaseClient } from "./index.js";

export async function importGarSnapshot(
  database: DatabaseClient,
  bytes: Uint8Array,
) {
  const snapshot = parseGarSnapshot(bytes);
  const releaseDate = new Date(snapshot.releaseDate);
  const regions = JSON.stringify(snapshot.regions);
  const localities = JSON.stringify(snapshot.localities);

  return database.$transaction(
    async (tx) => {
      const locks = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(50105, 1) AS locked
      `;
      if (!locks[0]?.locked) throw new Error("GAR import already running");

      const latest = await tx.garImport.findFirst({
        orderBy: { releaseDate: "desc" },
      });
      if (latest && latest.releaseDate.getTime() >= releaseDate.getTime()) {
        if (
          latest.releaseDate.getTime() === releaseDate.getTime() &&
          latest.payloadSha256 === snapshot.payloadSha256
        ) {
          return { status: "unchanged" as const, release: latest };
        }
        throw new Error("GAR release is older or conflicts with imported data");
      }

      const regionCount = await tx.$executeRaw`
        INSERT INTO regions (id, country_code, source, source_id, name, active)
        SELECT gen_random_uuid(), 'RU', 'gar', input."sourceId", input.name, input.active
        FROM jsonb_to_recordset(${regions}::jsonb)
          AS input("sourceId" text, name text, active boolean)
        ON CONFLICT (source, source_id) DO UPDATE SET
          name = EXCLUDED.name, active = EXCLUDED.active, updated_at = now()
      `;
      const localityCount = await tx.$executeRaw`
        INSERT INTO localities (id, region_id, source, source_id, name, active)
        SELECT gen_random_uuid(), r.id, 'gar', input."sourceId", input.name, input.active
        FROM jsonb_to_recordset(${localities}::jsonb)
          AS input("sourceId" text, "regionSourceId" text, name text, active boolean)
        JOIN regions r ON r.source = 'gar' AND r.country_code = 'RU'
          AND r.source_id = input."regionSourceId"
        ON CONFLICT (source, source_id) DO UPDATE SET
          region_id = EXCLUDED.region_id, name = EXCLUDED.name,
          active = EXCLUDED.active, updated_at = now()
      `;
      if (
        regionCount !== snapshot.regions.length ||
        localityCount !== snapshot.localities.length
      ) {
        throw new Error("GAR import count mismatch");
      }
      const release = await tx.garImport.create({
        data: {
          releaseDate,
          archiveSha256: snapshot.archiveSha256,
          payloadSha256: snapshot.payloadSha256,
          regionCount,
          localityCount,
        },
      });
      return { status: "imported" as const, release };
    },
    { isolationLevel: "ReadCommitted", timeout: 120000 },
  );
}
