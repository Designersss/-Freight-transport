import { open } from "node:fs/promises";
import { importGarSnapshot } from "./gar-import.js";
import { maxGarSnapshotBytes, parseGarSnapshot } from "./gar-snapshot.js";
import { createDatabaseClient } from "./index.js";

async function main() {
  const [mode, path, extra] = process.argv.slice(2);
  if ((mode !== "--check" && mode !== "--apply") || !path || extra) {
    throw new Error("Usage: geography:import --check|--apply snapshot.json");
  }
  const file = await open(path, "r");
  let bytes: Buffer;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxGarSnapshotBytes) {
      throw new Error("Invalid GAR snapshot file");
    }
    bytes = await file.readFile();
  } finally {
    await file.close();
  }
  const snapshot = parseGarSnapshot(bytes);
  const summary = {
    releaseDate: snapshot.releaseDate,
    archiveSha256: snapshot.archiveSha256,
    payloadSha256: snapshot.payloadSha256,
    regions: snapshot.regions.length,
    localities: snapshot.localities.length,
  };
  if (mode === "--check") {
    console.log(JSON.stringify({ status: "validated", ...summary }));
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL required");
  const database = createDatabaseClient(url);
  try {
    const result = await importGarSnapshot(database, bytes);
    console.log(JSON.stringify({ status: result.status, ...summary }));
  } finally {
    await database.$disconnect();
  }
}

main().catch(() => {
  // Do not print raw database or file errors containing deployment details.
  console.error("GAR import failed; verify input, release and database status");
  process.exitCode = 1;
});
