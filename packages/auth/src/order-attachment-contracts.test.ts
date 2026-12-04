import { describe, expect, it } from "vitest";
import {
  orderAttachmentCommandInput,
  orderAttachmentOutput,
  orderAttachmentUploadInput,
} from "./order-attachment-contracts.js";

const id = "32fd6511-31d1-4ba7-8cb0-d30d64cb7d88";
const upload = {
  orderId: id,
  id,
  fileName: "Документ.pdf",
  contentType: "application/pdf",
  base64: "JVBERg==",
};

describe("Order attachment contracts", () => {
  it("accepts a bounded upload and rejects unsupported metadata", () => {
    expect(orderAttachmentUploadInput.safeParse(upload).success).toBe(true);
    for (const fileName of [" ", "../file.pdf", "a\\b.pdf", "x".repeat(201)]) {
      expect(
        orderAttachmentUploadInput.safeParse({ ...upload, fileName }).success,
      ).toBe(false);
    }
    expect(
      orderAttachmentUploadInput.safeParse({
        ...upload,
        contentType: "text/html",
      }).success,
    ).toBe(false);
    expect(
      orderAttachmentUploadInput.safeParse({ ...upload, storageKey: "x" })
        .success,
    ).toBe(false);
  });

  it("requires order scope and does not expose storage keys", () => {
    expect(
      orderAttachmentCommandInput.safeParse({ action: "remove", id }).success,
    ).toBe(false);
    const item = {
      id,
      fileName: upload.fileName,
      contentType: upload.contentType,
      byteSize: 4,
      readyAt: "2030-01-01T00:00:00.000Z",
    };
    expect(orderAttachmentOutput.safeParse(item).success).toBe(true);
    expect(
      orderAttachmentOutput.safeParse({ ...item, storageKey: "private" })
        .success,
    ).toBe(false);
  });
});
