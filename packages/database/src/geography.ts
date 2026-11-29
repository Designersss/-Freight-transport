import type { DatabaseClient } from "./index.js";

const regionLimit = 200;
const localityLimit = 50;
const maxOffset = 10000;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function searchFilter(query: string) {
  const value = query.trim();
  if (value.length > 100 || value.includes("\0")) {
    throw new Error("Invalid geography search");
  }
  // Prisma contains uses LIKE/ILIKE; treat user wildcards as literal text.
  return {
    contains: value.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive" as const,
  };
}

function checkOffset(offset: number) {
  if (!Number.isInteger(offset) || offset < 0 || offset > maxOffset) {
    throw new Error("Invalid geography offset");
  }
}

function page<T>(items: T[], limit: number) {
  return { items: items.slice(0, limit), hasMore: items.length > limit };
}

export async function searchActiveRegions(
  database: DatabaseClient,
  query = "",
  offset = 0,
) {
  checkOffset(offset);
  const items = await database.region.findMany({
    where: {
      countryCode: "RU",
      active: true,
      name: searchFilter(query),
    },
    select: { id: true, name: true, countryCode: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: offset,
    take: regionLimit + 1,
  });
  return page(items, regionLimit);
}

export async function searchActiveLocalities(
  database: DatabaseClient,
  regionId: string,
  query = "",
  offset = 0,
) {
  checkOffset(offset);
  if (!uuidPattern.test(regionId)) {
    throw new Error("Invalid geography region");
  }
  const items = await database.locality.findMany({
    where: {
      regionId,
      active: true,
      region: { countryCode: "RU", active: true },
      name: searchFilter(query),
    },
    select: { id: true, name: true, regionId: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: offset,
    take: localityLimit + 1,
  });
  return page(items, localityLimit);
}
