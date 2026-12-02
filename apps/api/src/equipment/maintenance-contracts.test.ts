import {
  fleetCommandAllowed,
  fleetCommandInput,
  fleetCommandOutput,
  fleetCommandWrites,
} from "@freight/auth/contracts";
import { describe, expect, it } from "vitest";

const equipmentId = "9ee6ce11-34b6-49fc-b4af-e40e1dd2099a";
const id = "e78abed1-e5ec-4ec3-a15a-d80a0db8d3dd";

describe("Maintenance Fleet API contract", () => {
  it("allows only an owner and classifies reads as non-mutating", () => {
    for (const action of [
      "maintenance-list",
      "maintenance-meters",
      "maintenance-rule-list",
    ]) {
      const command = fleetCommandInput.parse({
        action,
        equipmentId,
        offset: 0,
      });
      expect(
        fleetCommandAllowed(
          { userId: "owner", role: "COMPANY_OWNER" },
          command,
        ),
      ).toBe(true);
      expect(
        fleetCommandAllowed({ userId: "driver", role: "DRIVER" }, command),
      ).toBe(false);
      expect(
        fleetCommandAllowed(
          { userId: "dispatcher", role: "DISPATCHER" },
          command,
        ),
      ).toBe(false);
      expect(fleetCommandWrites(command)).toBe(false);
    }
  });

  it("rejects foreign tenant fields, missing meter values and invalid revisions", () => {
    const command = {
      action: "maintenance-meter-record",
      equipmentId,
      input: {
        id,
        measuredAt: "2026-01-01T10:00:00.000Z",
        engineHours: "2450.50",
      },
    };
    expect(fleetCommandWrites(fleetCommandInput.parse(command))).toBe(true);
    expect(
      fleetCommandInput.safeParse({ ...command, companyId: id }).success,
    ).toBe(false);
    expect(
      fleetCommandInput.safeParse({
        ...command,
        input: { id, measuredAt: command.input.measuredAt },
      }).success,
    ).toBe(false);
    expect(
      fleetCommandInput.safeParse({
        action: "maintenance-change",
        equipmentId,
        id,
        mutation: { action: "start", revision: -1 },
      }).success,
    ).toBe(false);
  });

  it("accepts explicit nullable edits and rejects status or tenant injection", () => {
    const command = {
      action: "maintenance-change",
      equipmentId,
      id,
      mutation: {
        action: "edit",
        revision: 2,
        kind: "SERVICE",
        title: "Updated service",
        description: null,
        costRub: null,
      },
    };
    expect(fleetCommandWrites(fleetCommandInput.parse(command))).toBe(true);
    expect(
      fleetCommandInput.safeParse({
        ...command,
        mutation: { ...command.mutation, status: "COMPLETED" },
      }).success,
    ).toBe(false);
    expect(
      fleetCommandInput.safeParse({
        ...command,
        mutation: { ...command.mutation, costRub: "-1" },
      }).success,
    ).toBe(false);
    const rule = {
      action: "maintenance-rule-change",
      equipmentId,
      id,
      mutation: {
        action: "edit",
        revision: 2,
        settings: {
          title: "Updated rule",
          unit: "MONTHS",
          interval: 2,
          dueDate: "2027-01-31",
        },
      },
    };
    expect(fleetCommandWrites(fleetCommandInput.parse(rule))).toBe(true);
    expect(
      fleetCommandInput.safeParse({
        ...rule,
        mutation: {
          ...rule.mutation,
          settings: { ...rule.mutation.settings, companyId: id },
        },
      }).success,
    ).toBe(false);
  });

  it("preserves revisions in successful mutation output", () => {
    const saved = { outcome: "saved", id, revision: 1, cycle: 1 };
    expect(fleetCommandOutput.parse(saved)).toEqual(saved);
    expect(
      fleetCommandOutput.safeParse({ ...saved, companyId: equipmentId })
        .success,
    ).toBe(false);
  });
});
