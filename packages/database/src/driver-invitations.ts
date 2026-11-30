import { createHash, randomBytes } from "node:crypto";
import type { DatabaseClient, DatabaseTransaction } from "./index.js";

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invitationLifetimeMs = 7 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// All callers must derive the actor from an authenticated session or bot identity.
async function lockOwnedCompany(tx: DatabaseTransaction, ownerUserId: string) {
  const [owner] = await tx.$queryRaw<{ user_id: string }[]>`
    SELECT user_id FROM user_profiles
    WHERE user_id = ${ownerUserId}
      AND role = 'COMPANY_OWNER' AND status = 'ACTIVE'
    FOR UPDATE
  `;
  if (!owner) return null;
  const [company] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM companies
    WHERE owner_user_id = ${ownerUserId} AND status = 'ACTIVE'
    FOR UPDATE
  `;
  return company ?? null;
}

export async function createDriverInvitation(
  database: DatabaseClient,
  ownerUserId: string,
) {
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId);
    if (!company) return { outcome: "denied" as const };
    const token = randomBytes(32).toString("base64url");
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + invitationLifetimeMs);
    const invitation = await tx.driverInvitation.create({
      data: {
        companyId: company.id,
        tokenHash: hashToken(token),
        createdAt,
        expiresAt,
      },
      select: { id: true, expiresAt: true },
    });
    return { outcome: "created" as const, invitation, token };
  });
}

export async function revokeDriverInvitation(
  database: DatabaseClient,
  ownerUserId: string,
  invitationId: string,
) {
  if (!uuidPattern.test(invitationId)) {
    return { outcome: "not-found" as const };
  }
  return database.$transaction(async (tx) => {
    const company = await lockOwnedCompany(tx, ownerUserId);
    if (!company) return { outcome: "denied" as const };
    const updated = await tx.driverInvitation.updateMany({
      where: {
        id: invitationId,
        companyId: company.id,
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
    return updated.count === 1
      ? { outcome: "revoked" as const }
      : { outcome: "not-found" as const };
  });
}

export async function acceptDriverInvitation(
  database: DatabaseClient,
  driverUserId: string,
  token: string,
) {
  if (!tokenPattern.test(token)) return { outcome: "invalid" as const };
  return database.$transaction(async (tx) => {
    // Locate the company without locking; all writes lock profiles first,
    // then the company, then the invitation/membership.
    const tokenHash = hashToken(token);
    const locator = await tx.driverInvitation.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        companyId: true,
        company: { select: { ownerUserId: true } },
      },
    });
    if (!locator) return { outcome: "invalid" as const };

    const ownerUserId = locator.company.ownerUserId;
    if (driverUserId === ownerUserId) return { outcome: "denied" as const };
    const profiles = await tx.$queryRaw<{ user_id: string }[]>`
      SELECT user_id FROM user_profiles
      WHERE status = 'ACTIVE' AND (
        (user_id = ${driverUserId} AND role = 'DRIVER')
        OR (user_id = ${ownerUserId} AND role = 'COMPANY_OWNER')
      )
      ORDER BY user_id FOR UPDATE
    `;
    if (!profiles.some((profile) => profile.user_id === driverUserId)) {
      return { outcome: "denied" as const };
    }
    if (!profiles.some((profile) => profile.user_id === ownerUserId)) {
      return { outcome: "invalid" as const };
    }

    const [company] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM companies
      WHERE id = ${locator.companyId}::uuid
        AND owner_user_id = ${ownerUserId} AND status = 'ACTIVE'
      FOR UPDATE
    `;
    if (!company) return { outcome: "invalid" as const };
    const invitation = await tx.driverInvitation.findUnique({
      where: { id: locator.id },
    });
    const now = new Date();
    if (
      !invitation ||
      invitation.revokedAt ||
      invitation.acceptedAt ||
      invitation.expiresAt <= now
    ) {
      return { outcome: "invalid" as const };
    }
    const membership = { companyId: company.id, driverUserId };
    if (
      await tx.companyDriver.findUnique({
        where: { companyId_driverUserId: membership },
      })
    ) {
      return { outcome: "membership-exists" as const };
    }
    await tx.companyDriver.create({ data: { ...membership, joinedAt: now } });
    await tx.driverInvitation.update({
      where: { id: invitation.id },
      data: { acceptedAt: now, acceptedByUserId: driverUserId },
    });
    return { outcome: "joined" as const, companyId: company.id };
  });
}
