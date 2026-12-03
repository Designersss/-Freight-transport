import { randomUUID } from "node:crypto";
import { Prisma } from "../generated/client/index.js";
import { lockOwnedCompany } from "./company-access.js";
import type { DatabaseClient, DatabaseTransaction } from "./index.js";
import { appendOutboxEvent } from "./outbox.js";

export type DocumentSubject =
  | { kind: "equipment"; equipmentId: string }
  | { kind: "driver"; driverUserId: string }
  | { kind: "maintenance"; equipmentId: string; maintenanceId: string };

type DocumentMetadata =
  | {
      kind: "DOCUMENT";
      title: string;
      documentNumber: string;
      issuedOn: string;
      expiresOn?: string;
    }
  | { kind: "PHOTO" | "RECEIPT"; title: string };

export type ReserveDocumentInput = {
  id: string;
  subject: DocumentSubject;
  metadata: DocumentMetadata;
  contentType: "application/pdf" | "image/jpeg" | "image/png";
  byteSize: number;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validSubject(subject: DocumentSubject) {
  if (subject.kind === "driver") {
    return Boolean(subject.driverUserId && subject.driverUserId.length <= 200);
  }
  return (
    uuid.test(subject.equipmentId) &&
    (subject.kind !== "maintenance" || uuid.test(subject.maintenanceId))
  );
}

function subjectFields(subject: DocumentSubject) {
  return {
    equipmentId: subject.kind === "driver" ? null : subject.equipmentId,
    driverUserId: subject.kind === "driver" ? subject.driverUserId : null,
    maintenanceId:
      subject.kind === "maintenance" ? subject.maintenanceId : null,
  };
}

function dateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

function text(value: string, limit: number) {
  return (
    value.trim().length > 0 && value.length <= limit && !/\p{Cc}/u.test(value)
  );
}

function metadataFields(input: ReserveDocumentInput) {
  const { metadata, subject, byteSize, contentType } = input;
  if (
    !uuid.test(input.id) ||
    !validSubject(subject) ||
    !text(metadata.title, 200) ||
    !Number.isInteger(byteSize) ||
    byteSize < 1 ||
    byteSize > 10 * 1024 * 1024 ||
    !["application/pdf", "image/jpeg", "image/png"].includes(contentType)
  ) {
    return null;
  }
  const base = { kind: metadata.kind, title: metadata.title.trim() };
  if (metadata.kind === "DOCUMENT") {
    const issuedOn = dateOnly(metadata.issuedOn);
    const expiresOn = metadata.expiresOn ? dateOnly(metadata.expiresOn) : null;
    if (
      subject.kind === "maintenance" ||
      !text(metadata.documentNumber, 120) ||
      !issuedOn ||
      (metadata.expiresOn !== undefined && !expiresOn) ||
      (expiresOn && expiresOn < issuedOn)
    ) {
      return null;
    }
    return {
      ...base,
      documentNumber: metadata.documentNumber.trim(),
      issuedOn,
      expiresOn,
    };
  }
  if (
    (metadata.kind === "PHOTO" &&
      (subject.kind === "driver" || contentType === "application/pdf")) ||
    (metadata.kind === "RECEIPT" && subject.kind !== "maintenance")
  ) {
    return null;
  }
  return { ...base, documentNumber: null, issuedOn: null, expiresOn: null };
}

async function writableSubject(
  tx: DatabaseTransaction,
  companyId: string,
  subject: DocumentSubject,
) {
  if (subject.kind === "driver") {
    return Boolean(
      await tx.companyDriver.findFirst({
        where: {
          companyId,
          driverUserId: subject.driverUserId,
          endedAt: null,
          driver: { role: "DRIVER", status: "ACTIVE" },
        },
        select: { driverUserId: true },
      }),
    );
  }
  const equipment = await tx.companyEquipment.findFirst({
    where: {
      companyId,
      id: subject.equipmentId,
      status: { not: "ARCHIVED" },
    },
    select: { id: true },
  });
  if (!equipment) return false;
  if (subject.kind !== "maintenance") return true;
  return Boolean(
    await tx.equipmentMaintenance.findFirst({
      where: {
        companyId,
        equipmentId: subject.equipmentId,
        id: subject.maintenanceId,
      },
      select: { id: true },
    }),
  );
}

function lockSubject(
  tx: DatabaseTransaction,
  ownerUserId: string,
  subject: DocumentSubject,
) {
  return lockOwnedCompany(
    tx,
    ownerUserId,
    subject.kind === "driver" ? subject.driverUserId : undefined,
  );
}

function readableBy(actorUserId: string): Prisma.CompanyDocumentWhereInput {
  const owned = {
    ownerUserId: actorUserId,
    status: "ACTIVE",
    owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
  } satisfies Prisma.CompanyWhereInput;
  const membership = {
    driverUserId: actorUserId,
    endedAt: null,
    driver: { role: "DRIVER", status: "ACTIVE" },
    company: {
      status: "ACTIVE",
      owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
    },
  } satisfies Prisma.CompanyDriverWhereInput;
  return {
    readyAt: { not: null },
    OR: [
      { equipment: { company: owned } },
      { membership: { company: owned } },
      {
        kind: "DOCUMENT",
        archivedAt: null,
        membership,
      },
      {
        kind: "DOCUMENT",
        archivedAt: null,
        maintenanceId: null,
        equipment: {
          status: { not: "ARCHIVED" },
          assignments: { some: { endedAt: null, membership } },
        },
      },
    ],
  };
}

const metadataSelect = {
  id: true,
  kind: true,
  title: true,
  documentNumber: true,
  issuedOn: true,
  expiresOn: true,
  timeZone: true,
  contentType: true,
  byteSize: true,
  createdAt: true,
  archivedAt: true,
} satisfies Prisma.CompanyDocumentSelect;

type Metadata = Prisma.CompanyDocumentGetPayload<{
  select: typeof metadataSelect;
}>;

function serializeDocument(row: Metadata) {
  return {
    ...row,
    issuedOn: row.issuedOn?.toISOString().slice(0, 10) ?? null,
    expiresOn: row.expiresOn?.toISOString().slice(0, 10) ?? null,
    createdAt: row.createdAt.toISOString(),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

export async function listCompanyDocuments(
  database: DatabaseClient,
  actorUserId: string,
  companyId: string,
  subject: DocumentSubject,
  offset = 0,
) {
  if (
    !uuid.test(companyId) ||
    !validSubject(subject) ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 10_000
  ) {
    return { outcome: "invalid" as const };
  }
  const rows = await database.companyDocument.findMany({
    where: {
      companyId,
      ...subjectFields(subject),
      ...readableBy(actorUserId),
    },
    select: metadataSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: 51,
  });
  // An inaccessible resource and an empty collection have the same response.
  return {
    outcome: "found" as const,
    items: rows.slice(0, 50).map(serializeDocument),
    hasMore: rows.length > 50,
  };
}

// Internal download lookup. Never serialize the storage key into a public DTO.
// Re-run this lookup after storage I/O and before sending the attachment.
export async function readCompanyDocumentFile(
  database: DatabaseClient,
  actorUserId: string,
  id: string,
) {
  if (!uuid.test(id)) return { outcome: "invalid" as const };
  const row = await database.companyDocument.findFirst({
    where: { id, ...readableBy(actorUserId) },
    select: { ...metadataSelect, storageKey: true },
  });
  if (!row) return { outcome: "not-found" as const };
  const { storageKey, ...metadata } = row;
  return {
    outcome: "found" as const,
    storageKey,
    document: serializeDocument(metadata),
  };
}

function conflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ["P2002", "P2034"].includes(error.code)
  );
}

// This internal operation records ownership before any S3 write. A duplicate
// ID never grants a second writer access to an existing storage key.
export async function reserveCompanyDocument(
  database: DatabaseClient,
  ownerUserId: string,
  input: ReserveDocumentInput,
) {
  const metadata = metadataFields(input);
  if (!metadata) return { outcome: "invalid" as const };
  try {
    return await database.$transaction(async (tx) => {
      const company = await lockSubject(tx, ownerUserId, input.subject);
      if (!company) return { outcome: "denied" as const };
      if (!(await writableSubject(tx, company.id, input.subject))) {
        return { outcome: "not-found" as const };
      }
      const profile = await tx.userProfile.findUniqueOrThrow({
        where: { userId: ownerUserId },
        select: { timeZone: true },
      });
      const row = await tx.companyDocument.create({
        data: {
          id: input.id,
          companyId: company.id,
          ...subjectFields(input.subject),
          ...metadata,
          timeZone: profile.timeZone,
          storageKey: `files/${randomUUID()}`,
          contentType: input.contentType,
          byteSize: input.byteSize,
        },
        select: { id: true, storageKey: true, cleanupAfter: true },
      });
      return {
        outcome: "reserved" as const,
        id: row.id,
        storageKey: row.storageKey,
        expiresAt: row.cleanupAfter.toISOString(),
      };
    });
  } catch (error) {
    if (conflict(error)) return { outcome: "conflict" as const };
    throw error;
  }
}

type StoredDocument = {
  id: string;
  storageKey: string;
  contentType: string;
  byteSize: number;
};

// Only the trusted upload coordinator may call this after the storage write.
// No client command may directly publish an arbitrary receipt.
export async function publishCompanyDocument(
  database: DatabaseClient,
  ownerUserId: string,
  subject: DocumentSubject,
  stored: StoredDocument,
  replacesId?: string,
) {
  if (
    !validSubject(subject) ||
    !uuid.test(stored.id) ||
    (replacesId !== undefined &&
      (!uuid.test(replacesId) || replacesId === stored.id))
  ) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(async (tx) => {
    const company = await lockSubject(tx, ownerUserId, subject);
    if (!company) return { outcome: "denied" as const };
    if (!(await writableSubject(tx, company.id, subject))) {
      return { outcome: "not-found" as const };
    }
    const where = { companyId: company.id, ...subjectFields(subject) };
    const pending = await tx.companyDocument.findFirst({
      where: {
        ...where,
        id: stored.id,
        storageKey: stored.storageKey,
        contentType: stored.contentType,
        byteSize: stored.byteSize,
        readyAt: null,
      },
      select: { id: true, kind: true },
    });
    if (!pending) return { outcome: "conflict" as const };
    const replaced = replacesId
      ? await tx.companyDocument.findFirst({
          where: {
            ...where,
            id: replacesId,
            kind: pending.kind,
            readyAt: { not: null },
            archivedAt: null,
          },
          select: { id: true },
        })
      : null;
    if (replacesId && !replaced) return { outcome: "conflict" as const };
    // Compete with cleanup on the same row. The DB clock is authoritative.
    const published = await tx.$executeRaw`
      UPDATE company_documents
      SET ready_at = clock_timestamp()
      WHERE id = ${pending.id}::uuid AND ready_at IS NULL
        AND cleanup_attempts = 0 AND cleanup_after > clock_timestamp()
        AND created_at + interval '10 minutes' > clock_timestamp()
    `;
    if (published !== 1) return { outcome: "conflict" as const };
    if (replaced) {
      await tx.companyDocument.update({
        where: { id: replaced.id },
        data: { archivedAt: new Date() },
      });
      await appendOutboxEvent(tx, {
        eventType: "document.archived.v1",
        aggregateId: replaced.id,
        payload: { companyId: company.id, actorUserId: ownerUserId },
      });
    }
    await appendOutboxEvent(tx, {
      eventType: "document.created.v1",
      aggregateId: pending.id,
      payload: { companyId: company.id, actorUserId: ownerUserId },
    });
    return { outcome: "saved" as const, id: pending.id };
  });
}

export async function archiveCompanyDocument(
  database: DatabaseClient,
  ownerUserId: string,
  subject: DocumentSubject,
  id: string,
) {
  if (!validSubject(subject) || !uuid.test(id)) {
    return { outcome: "invalid" as const };
  }
  return database.$transaction(async (tx) => {
    const company = await lockSubject(tx, ownerUserId, subject);
    if (!company) return { outcome: "denied" as const };
    if (!(await writableSubject(tx, company.id, subject))) {
      return { outcome: "not-found" as const };
    }
    const row = await tx.companyDocument.findFirst({
      where: {
        companyId: company.id,
        ...subjectFields(subject),
        id,
        readyAt: { not: null },
      },
      select: { id: true, archivedAt: true },
    });
    if (!row) return { outcome: "not-found" as const };
    if (!row.archivedAt) {
      await tx.companyDocument.update({
        where: { id },
        data: { archivedAt: new Date() },
      });
      await appendOutboxEvent(tx, {
        eventType: "document.archived.v1",
        aggregateId: id,
        payload: { companyId: company.id, actorUserId: ownerUserId },
      });
    }
    return { outcome: "saved" as const, id };
  });
}
