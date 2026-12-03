import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_UPLOAD_BODY_LIMIT,
  documentCommandInput,
  documentCommandOutput,
  documentDownloadInput,
  documentUploadInput,
} from "@freight/auth/contracts";
import { describe, expect, it } from "vitest";

describe("Private document contract", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  const subject = { kind: "equipment", equipmentId: id };
  const upload = {
    id,
    subject,
    metadata: {
      kind: "DOCUMENT",
      title: "Registration",
      documentNumber: "TEST-1",
      issuedOn: "2026-01-01",
    },
    contentType: "application/pdf",
    base64: "JVBERi0=",
  };

  it("accepts only explicit subjects and rejects ownership and storage overrides", () => {
    expect(documentUploadInput.safeParse(upload).success).toBe(true);
    for (const extra of [
      { companyId: id },
      { ownerUserId: "owner" },
      { storageKey: "files/secret" },
      { readyAt: "2026-01-01T00:00:00Z" },
      { byteSize: 1 },
    ]) {
      expect(
        documentUploadInput.safeParse({ ...upload, ...extra }).success,
      ).toBe(false);
    }
    expect(
      documentUploadInput.safeParse({
        ...upload,
        subject: { kind: "equipment", equipmentId: id, driverUserId: "driver" },
      }).success,
    ).toBe(false);
    expect(
      documentDownloadInput.safeParse({ id, storageKey: "secret" }).success,
    ).toBe(false);
  });

  it("bounds the encoded payload, allowed types and list pagination", () => {
    const encodedLimit = Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4;
    expect(DOCUMENT_UPLOAD_BODY_LIMIT).toBe(encodedLimit + 16_384);
    expect(
      documentUploadInput.safeParse({
        ...upload,
        base64: "A".repeat(encodedLimit + 1),
      }).success,
    ).toBe(false);
    expect(
      documentUploadInput.safeParse({ ...upload, contentType: "text/html" })
        .success,
    ).toBe(false);
    const list = { action: "list", companyId: id, subject, offset: 0 };
    expect(documentCommandInput.safeParse(list).success).toBe(true);
    expect(
      documentCommandInput.safeParse({ ...list, offset: 10001 }).success,
    ).toBe(false);
  });

  it("rejects leaked keys in public output", () => {
    const item = {
      id,
      kind: "DOCUMENT",
      title: "Registration",
      documentNumber: "TEST-1",
      issuedOn: "2026-01-01",
      expiresOn: null,
      timeZone: "UTC",
      contentType: "application/pdf",
      byteSize: 20,
      createdAt: "2026-01-01T00:00:00.000Z",
      archivedAt: null,
    };
    const output = { outcome: "found", items: [item], hasMore: false };
    expect(documentCommandOutput.safeParse(output).success).toBe(true);
    expect(
      documentCommandOutput.safeParse({
        ...output,
        items: [{ ...item, storageKey: "files/secret" }],
      }).success,
    ).toBe(false);
  });
});
