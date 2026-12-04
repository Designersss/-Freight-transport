import {
  type orderAttachmentCommandInput,
  type orderAttachmentDownloadInput,
  type orderAttachmentUploadInput,
} from "@freight/auth/contracts";
import type { z } from "zod";

type AttachmentRequest =
  | { operation: "command"; body: z.infer<typeof orderAttachmentCommandInput> }
  | { operation: "upload"; body: z.infer<typeof orderAttachmentUploadInput> }
  | {
      operation: "download";
      body: z.infer<typeof orderAttachmentDownloadInput>;
    };

export function requestOrderAttachment(
  request: AttachmentRequest,
  signal?: AbortSignal,
) {
  const path = "/api/auth/orders/attachments";
  const suffix = request.operation === "command" ? "" : `/${request.operation}`;
  const timeout = AbortSignal.timeout(
    request.operation === "command" ? 25_000 : 45_000,
  );
  return fetch(path + suffix, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    body: JSON.stringify(request.body),
  });
}
