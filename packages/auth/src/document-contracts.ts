import { z } from "zod";

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
const encodedLimit = Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4;
export const DOCUMENT_UPLOAD_BODY_LIMIT = encodedLimit + 16_384;

const title = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/\p{Cc}/u.test(value));
export const documentSubject = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("equipment"), equipmentId: z.uuid() }),
  z.strictObject({
    kind: z.literal("driver"),
    driverUserId: z.string().min(1).max(200),
  }),
  z.strictObject({
    kind: z.literal("maintenance"),
    equipmentId: z.uuid(),
    maintenanceId: z.uuid(),
  }),
]);

export const documentMetadata = z.union([
  z.strictObject({
    kind: z.literal("DOCUMENT"),
    title,
    documentNumber: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .refine((value) => !/\p{Cc}/u.test(value)),
    issuedOn: z.iso.date(),
    expiresOn: z.iso.date().optional(),
  }),
  z.strictObject({ kind: z.enum(["PHOTO", "RECEIPT"]), title }),
]);

export const documentContentType = z.enum([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);

export const documentCommandInput = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    companyId: z.uuid(),
    subject: documentSubject,
    offset: z.number().int().min(0).max(10000),
  }),
  z.strictObject({
    action: z.literal("archive"),
    subject: documentSubject,
    id: z.uuid(),
  }),
]);

export const documentUploadInput = z.strictObject({
  id: z.uuid(),
  subject: documentSubject,
  metadata: documentMetadata,
  contentType: documentContentType,
  base64: z.string().min(4).max(encodedLimit),
  replacesId: z.uuid().optional(),
});

export const documentDownloadInput = z.strictObject({ id: z.uuid() });

export const documentOutput = z.strictObject({
  id: z.uuid(),
  kind: z.enum(["DOCUMENT", "PHOTO", "RECEIPT"]),
  title: z.string().max(200),
  documentNumber: z.string().max(120).nullable(),
  issuedOn: z.iso.date().nullable(),
  expiresOn: z.iso.date().nullable(),
  timeZone: z.string().max(100),
  contentType: documentContentType,
  byteSize: z.number().int().min(1).max(DOCUMENT_MAX_BYTES),
  createdAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
});

export const documentSavedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id: z.uuid(),
});

export const documentCommandOutput = z.discriminatedUnion("outcome", [
  z.strictObject({
    outcome: z.literal("found"),
    items: z.array(documentOutput).max(50),
    hasMore: z.boolean(),
  }),
  documentSavedOutput,
]);

export type DocumentSubject = z.infer<typeof documentSubject>;
export type DocumentReservationInput = Pick<
  z.infer<typeof documentUploadInput>,
  "id" | "subject" | "metadata" | "contentType"
> & { byteSize: number };

export interface DocumentDirectory {
  listDocuments(
    actorUserId: string,
    companyId: string,
    subject: DocumentSubject,
    offset: number,
  ): Promise<unknown>;
  readDocumentFile(actorUserId: string, id: string): Promise<unknown>;
  reserveDocument(
    ownerUserId: string,
    input: DocumentReservationInput,
  ): Promise<unknown>;
  publishDocument(
    ownerUserId: string,
    subject: DocumentSubject,
    stored: {
      id: string;
      storageKey: string;
      contentType: string;
      byteSize: number;
    },
    replacesId?: string,
  ): Promise<unknown>;
  archiveDocument(
    ownerUserId: string,
    subject: DocumentSubject,
    id: string,
  ): Promise<unknown>;
}
