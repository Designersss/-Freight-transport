import { describe, expect, it } from "vitest";
import { parseMaintenanceMessage } from "./maintenance.js";

const id = "1b7a89d1-1b4a-4a76-8a5a-548744bcac44";

describe("Telegram maintenance input", () => {
  it("uses the shared contract and preserves zero cost", () => {
    expect(
      parseMaintenanceMessage(
        id,
        id,
        "SERVICE",
        "historical",
        "Oil change\n2026-01-15 08:00\n2026-01-15 16:00\n0",
        "Europe/Moscow",
      ),
    ).toMatchObject({
      action: "maintenance-create",
      equipmentId: id,
      input: {
        id,
        kind: "SERVICE",
        mode: "historical",
        title: "Oil change",
        costRub: "0",
        startAt: "2026-01-15T08:00:00.000+03:00",
        endAt: "2026-01-15T16:00:00.000+03:00",
        timeZone: "Europe/Moscow",
      },
    });
  });

  it("rejects reversed intervals, ambiguous times and invalid costs", () => {
    for (const value of [
      "Repair\n2030-01-15 16:00\n2030-01-15 08:00",
      "Repair\n2026-10-25 02:30\n2026-10-25 04:30",
      "Repair\n2030-01-15 08:00\n2030-01-15 16:00\n-1",
      "Repair\n2030-01-15 08:00\n2030-01-15 16:00\n1.001",
    ]) {
      expect(
        parseMaintenanceMessage(
          id,
          id,
          "REPAIR",
          "planned",
          value,
          "Europe/Stockholm",
        ),
      ).toBeNull();
    }
  });
});
