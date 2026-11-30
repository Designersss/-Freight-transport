import {
  fleetCommandAllowed,
  fleetCommandInput,
  fleetCommandOutput,
  fleetCommandWrites,
} from "@freight/auth/contracts";
import { describe, expect, it } from "vitest";

describe("Fleet contract", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";

  it("rejects actor and tenant overrides and invalid amounts", () => {
    const command = {
      action: "driver-rate",
      driverUserId: "driver-id",
      categoryId: id,
      hourlyRate: "125.50",
    };
    expect(fleetCommandInput.safeParse(command).success).toBe(true);
    for (const extra of [
      { companyId: id },
      { ownerUserId: id },
      { role: "DRIVER" },
    ]) {
      expect(
        fleetCommandInput.safeParse({ ...command, ...extra }).success,
      ).toBe(false);
    }
    for (const hourlyRate of ["0", "-1", "1.001", "1e2", "10000000000"]) {
      expect(
        fleetCommandInput.safeParse({ ...command, hourlyRate }).success,
      ).toBe(false);
    }
  });

  it("requires a nonblank free-text registration number", () => {
    const details = { brand: "Test", model: "Machine" };
    for (const command of [
      { action: "equipment-create", categoryId: id },
      { action: "equipment-update", equipmentId: id },
    ]) {
      const input = { ...command, ...details };
      expect(fleetCommandInput.safeParse(input).success).toBe(false);
      for (const registrationNumber of [null, "", "   ", "a".repeat(41)]) {
        expect(
          fleetCommandInput.safeParse({ ...input, registrationNumber }).success,
        ).toBe(false);
      }
      expect(
        fleetCommandInput.safeParse({
          ...input,
          registrationNumber: "Свободный номер / 123",
        }).success,
      ).toBe(true);
    }
  });

  it("separates company-owner and driver commands", () => {
    const owner = { userId: "owner", role: "COMPANY_OWNER" as const };
    const driver = { userId: "driver", role: "DRIVER" as const };
    const dispatcher = { userId: "dispatcher", role: "DISPATCHER" as const };
    const list = fleetCommandInput.parse({
      action: "equipment-list",
      offset: 0,
      archived: false,
    });
    const mine = fleetCommandInput.parse({ action: "my-companies", offset: 0 });
    const invite = fleetCommandInput.parse({ action: "invitation-create" });
    expect(fleetCommandAllowed(owner, list)).toBe(true);
    expect(fleetCommandAllowed(driver, list)).toBe(false);
    expect(fleetCommandAllowed(dispatcher, list)).toBe(false);
    expect(fleetCommandAllowed(owner, mine)).toBe(false);
    expect(fleetCommandAllowed(driver, mine)).toBe(true);
    expect(fleetCommandWrites(list)).toBe(false);
    expect(fleetCommandWrites(invite)).toBe(true);
  });

  it("rejects secret fields in the response contract", () => {
    const invitation = {
      outcome: "found",
      companyStatus: "ACTIVE",
      hasMore: false,
      items: [
        {
          id,
          createdAt: "2026-11-30T00:00:00.000Z",
          expiresAt: "2026-12-07T00:00:00.000Z",
          revokedAt: null,
          acceptedAt: null,
        },
      ],
    };
    expect(fleetCommandOutput.safeParse(invitation).success).toBe(true);
    const leaked = {
      ...invitation,
      items: invitation.items.map((item) => ({ ...item, tokenHash: "secret" })),
    };
    expect(fleetCommandOutput.safeParse(leaked).success).toBe(false);
  });
});
