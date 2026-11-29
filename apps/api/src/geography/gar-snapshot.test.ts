import { parseGarSnapshot } from "@freight/database";
import { describe, expect, it } from "vitest";

const regionId = "11111111-1111-4111-8111-111111111111";
const localityId = "22222222-2222-4222-8222-222222222222";
const valid = {
  version: 1,
  releaseDate: "2026-11-27",
  archiveSha256: "a".repeat(64),
  regions: [{ sourceId: regionId, name: "Test region", active: true }],
  localities: [
    {
      sourceId: localityId,
      regionSourceId: regionId,
      name: "Test locality",
      active: true,
    },
  ],
};

function parse(value: unknown) {
  return parseGarSnapshot(Buffer.from(JSON.stringify(value)));
}

describe("Normalized GAR snapshot", () => {
  it("validates a release and records its content hash", () => {
    const result = parse(valid);
    expect(result.releaseDate).toBe(valid.releaseDate);
    expect(result.regions).toEqual(valid.regions);
    expect(result.localities).toEqual(valid.localities);
    expect(result.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(parse(valid).payloadSha256).toBe(result.payloadSha256);
  });

  it("rejects duplicated identifiers", () => {
    expect(() =>
      parse({ ...valid, regions: [...valid.regions, ...valid.regions] }),
    ).toThrow("Duplicate GAR identifier");
  });

  it("rejects missing parent regions", () => {
    expect(() =>
      parse({
        ...valid,
        localities: [{ ...valid.localities[0], regionSourceId: localityId }],
      }),
    ).toThrow("Missing GAR locality region");
  });

  it("rejects invalid manifest and dates", () => {
    for (const patch of [
      { releaseDate: "2026-02-30" },
      { archiveSha256: "invalid" },
      { version: 2 },
      { localities: [] },
    ]) {
      expect(() => parse({ ...valid, ...patch })).toThrow();
    }
  });
});
