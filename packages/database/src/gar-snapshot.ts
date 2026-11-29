import { createHash } from "node:crypto";

export const maxGarSnapshotBytes = 64 * 1024 * 1024;

type RegionRow = {
  sourceId: string;
  name: string;
  active: boolean;
};

type LocalityRow = RegionRow & { regionSourceId: string };

export type GarSnapshot = {
  releaseDate: string;
  archiveSha256: string;
  payloadSha256: string;
  regions: RegionRow[];
  localities: LocalityRow[];
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function guid(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new Error("Invalid GAR object identifier");
  }
  return value.toLowerCase();
}

function row(value: unknown): RegionRow {
  if (
    !record(value) ||
    typeof value.name !== "string" ||
    value.name.length === 0 ||
    value.name.length > 300 ||
    value.name !== value.name.trim() ||
    typeof value.active !== "boolean"
  ) {
    throw new Error("Invalid GAR object");
  }
  return {
    sourceId: guid(value.sourceId),
    name: value.name,
    active: value.active,
  };
}

function checkUnique(rows: RegionRow[]) {
  const ids = new Set(rows.map((item) => item.sourceId));
  if (ids.size !== rows.length) throw new Error("Duplicate GAR identifier");
  return ids;
}

export function parseGarSnapshot(bytes: Uint8Array): GarSnapshot {
  if (bytes.length === 0 || bytes.length > maxGarSnapshotBytes) {
    throw new Error("Invalid GAR snapshot size");
  }
  const value: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  if (
    !record(value) ||
    value.version !== 1 ||
    typeof value.releaseDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.releaseDate) ||
    typeof value.archiveSha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(value.archiveSha256) ||
    !Array.isArray(value.regions) ||
    value.regions.length === 0 ||
    value.regions.length > 200 ||
    !Array.isArray(value.localities) ||
    value.localities.length === 0 ||
    value.localities.length > 300000
  ) {
    throw new Error("Invalid GAR snapshot manifest");
  }
  const date = new Date(value.releaseDate);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value.releaseDate
  ) {
    throw new Error("Invalid GAR release date");
  }
  const regions = value.regions.map(row);
  const regionIds = checkUnique(regions);
  const localities = value.localities.map((item: unknown): LocalityRow => {
    if (!record(item)) throw new Error("Invalid GAR locality");
    const regionSourceId = guid(item.regionSourceId);
    if (!regionIds.has(regionSourceId)) {
      throw new Error("Missing GAR locality region");
    }
    return { ...row(item), regionSourceId };
  });
  checkUnique(localities);
  return {
    releaseDate: value.releaseDate,
    archiveSha256: value.archiveSha256,
    payloadSha256: createHash("sha256").update(bytes).digest("hex"),
    regions,
    localities,
  };
}
