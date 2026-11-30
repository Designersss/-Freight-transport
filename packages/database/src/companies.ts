import { Prisma } from "../generated/client/index.js";
import type { DatabaseClient, DatabaseTransaction } from "./index.js";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ownerUserId must come from a validated public principal, never request input.
// This is an internal query, not an authorization check for an HTTP session.
export async function readOwnedCompany(
  database: DatabaseTransaction,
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
  };
}

interface CompanySettings {
  name: string;
  regionIds: readonly string[];
}

// The caller must authenticate the session and derive ownerUserId on the server.
// A complete replacement is serialized against other edits and admin blocking.
export async function updateOwnedCompany(
  database: DatabaseClient,
  ownerUserId: string,
  input: CompanySettings,
) {
  const name = input.name.trim();
  if (!name || name.length > 200 || /\p{Cc}/u.test(input.name)) {
    return { outcome: "invalid-name" as const };
  }
  if (
    input.regionIds.length === 0 ||
    input.regionIds.length > 200 ||
    input.regionIds.some((id) => !uuidPattern.test(id))
  ) {
    return { outcome: "invalid-regions" as const };
  }
  const regionIds = input.regionIds.map((id) => id.toLowerCase()).sort();
  if (new Set(regionIds).size !== regionIds.length) {
    return { outcome: "invalid-regions" as const };
  }

  return database.$transaction(
    async (tx) => {
      // Lock in profile -> company -> sorted region order. A profile
      // deactivation or admin company block cannot interleave with this write.
      const owners = await tx.$queryRaw<{ user_id: string }[]>`
        SELECT user_id FROM user_profiles
        WHERE user_id = ${ownerUserId}
          AND role = 'COMPANY_OWNER' AND status = 'ACTIVE'
        FOR UPDATE
      `;
      if (owners.length !== 1) return { outcome: "denied" as const };

      const [company] = await tx.$queryRaw<
        { id: string; status: "ACTIVE" | "BLOCKED" }[]
      >`
        SELECT id, status FROM companies
        WHERE owner_user_id = ${ownerUserId}
        FOR UPDATE
      `;
      if (!company) return { outcome: "not-found" as const };
      if (company.status !== "ACTIVE")
        return { outcome: "blocked" as const };

      // FOR SHARE also conflicts with updates to the active flag.
      const regions = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM regions
        WHERE id IN (${Prisma.join(regionIds.map((id) => Prisma.sql`${id}::uuid`))})
          AND country_code = 'RU' AND active
        ORDER BY id
        FOR SHARE
      `;
      if (regions.length !== regionIds.length) {
        return { outcome: "invalid-regions" as const };
      }

      await tx.company.update({
        where: { id: company.id },
        data: { name },
      });
      await tx.companyRegion.deleteMany({
        where: { companyId: company.id, regionId: { notIn: regionIds } },
      });
      await tx.companyRegion.createMany({
        data: regionIds.map((regionId) => ({
          companyId: company.id,
          regionId,
        })),
        skipDuplicates: true,
      });
      const saved = await readOwnedCompany(tx, ownerUserId);
      if (!saved) throw new Error("Company ownership changed during update");
      return { outcome: "saved" as const, company: saved };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
  );
}
