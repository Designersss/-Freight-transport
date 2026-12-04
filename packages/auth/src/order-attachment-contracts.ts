import { z } from "zod";
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_UPLOAD_BODY_LIMIT,
  documentContentType,
} from "./document-contracts.js";

export const ORDER_ATTACHMENT_UPLOAD_BODY_LIMIT = DOCUMENT_UPLOAD_BODY_LIMIT;

const fileName = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => {
    const normalized = value.normalize("NFC").trim();
    return !!normalized && !/[\\/\p{Cc}\p{Cf}\p{Cs}]/u.test(normalized);
  });

export const orderAttachmentCommandInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list"), orderId: z.uuid() }),
  z.strictObject({
    action: z.literal("remove"),
    orderId: z.uuid(),
    id: z.uuid(),
  }),
]);

export const orderAttachmentDownloadInput = z.strictObject({
  orderId: z.uuid(),
  id: z.uuid(),
});

export const orderAttachmentUploadInput = z.strictObject({
  orderId: z.uuid(),
  id: z.uuid(),
  fileName,
  contentType: documentContentType,
  base64: z
    .string()
    .min(4)
    .max(Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4),
});

export const orderAttachmentOutput = z.strictObject({
  id: z.uuid(),
  fileName,
  contentType: documentContentType,
  byteSize: z.number().int().min(1).max(DOCUMENT_MAX_BYTES),
  readyAt: z.iso.datetime(),
});

export const orderAttachmentSavedOutput = z.strictObject({
  outcome: z.literal("saved"),
  id: z.uuid(),
});

export const orderAttachmentCommandOutput = z.discriminatedUnion("outcome", [
  z.strictObject({
    outcome: z.literal("found"),
    items: z.array(orderAttachmentOutput).max(10),
  }),
  z.strictObject({ outcome: z.literal("removed"), id: z.uuid() }),
]);

export type OrderAttachmentReservationInput = Pick<
  z.infer<typeof orderAttachmentUploadInput>,
  "orderId" | "id" | "fileName" | "contentType"
> & { byteSize: number };

export interface OrderAttachmentDirectory {
  listAttachments(actorUserId: string, orderId: string): Promise<unknown>;
  readAttachmentFile(
    actorUserId: string,
    orderId: string,
    id: string,
  ): Promise<unknown>;
  reserveAttachment(
    actorUserId: string,
    input: OrderAttachmentReservationInput,
  ): Promise<unknown>;
  publishAttachment(
    actorUserId: string,
    input: {
      orderId: string;
      id: string;
      storageKey: string;
      contentType: string;
      byteSize: number;
    },
  ): Promise<unknown>;
  removeAttachment(
    actorUserId: string,
    orderId: string,
    id: string,
  ): Promise<unknown>;
}
