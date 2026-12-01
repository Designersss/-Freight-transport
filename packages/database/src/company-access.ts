import type { DatabaseTransaction } from "./index.js";

// Actor IDs must come from the authenticated server principal.
export async function lockOwnedCompany(
  tx: DatabaseTransaction,
  ownerUserId: string,
  driverUserId?: string,
) {
  // Lock profiles in the same order as invitation acceptance.
  const profiles = await tx.$queryRaw<{ user_id: string }[]>`
    SELECT user_id FROM user_profiles
    WHERE status = 'ACTIVE' AND (
      (user_id = ${ownerUserId} AND role = 'COMPANY_OWNER')
      OR (user_id = ${driverUserId ?? ""} AND role = 'DRIVER')
    )
    ORDER BY user_id FOR UPDATE
  `;
  if (!profiles.some((profile) => profile.user_id === ownerUserId)) {
    return null;
  }
  if (
    driverUserId !== undefined &&
    (driverUserId === ownerUserId ||
      !profiles.some((profile) => profile.user_id === driverUserId))
  ) {
    return null;
  }
  const [company] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM companies
    WHERE owner_user_id = ${ownerUserId} AND status = 'ACTIVE'
    FOR UPDATE
  `;
  return company ?? null;
}

export async function lockActiveCategory(
  tx: DatabaseTransaction,
  categoryId: string,
) {
  const [category] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM equipment_categories
    WHERE id = ${categoryId}::uuid AND active
    FOR SHARE
  `;
  return category ?? null;
}
