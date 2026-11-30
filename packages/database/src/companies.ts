import type { DatabaseClient } from "./index.js";

// ownerUserId must come from a validated public principal, never request input.
// This is an internal query, not an authorization check for an HTTP session.
export async function readOwnedCompany(
  database: DatabaseClient,
  ownerUserId: string,
) {
  const company = await database.company.findFirst({
    where: {
      ownerUserId,
      owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
    },
    select: {
      id: true,
      name: true,
      status: true,
      regions: {
        select: {
          region: {
            select: { id: true, name: true, countryCode: true, active: true },
          },
        },
        orderBy: { regionId: "asc" },
      },
    },
  });
  if (!company) return null;
  const regions = company.regions.map(({ region }) => region);
  return {
    id: company.id,
    name: company.name,
    status: company.status,
    regions,
    requiresSetup: !regions.some(
      (region) => region.active && region.countryCode === "RU",
    ),
  };
}
