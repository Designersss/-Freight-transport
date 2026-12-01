import { describe, expect, it } from "vitest";
import { calendarRange, parseDowntimeMessage } from "./calendar.js";

const equipmentId = "1b7a89d1-1b4a-4a76-8a5a-548744bcac44";

describe("Telegram calendar input", () => {
  it("uses local Monday and calendar-month boundaries", () => {
    expect(
      calendarRange("week", "Europe/Moscow", "2030-01-02"),
    ).toMatchObject({
      startAt: "2029-12-30T21:00:00.000Z",
      endAt: "2030-01-06T21:00:00.000Z",
      next: "2030-01-07",
    });
    expect(
      calendarRange("month", "Europe/Moscow", "2032-02-29"),
    ).toMatchObject({
      startAt: "2032-01-31T21:00:00.000Z",
      endAt: "2032-02-29T21:00:00.000Z",
    });
    expect(
      calendarRange(
        "day",
        "Europe/Moscow",
        undefined,
        new Date("2030-01-01T22:00:00Z"),
      ).date,
    ).toBe("2030-01-02");
    for (const [date, hours] of [
      ["2026-03-29", 23],
      ["2026-10-25", 25],
    ] as const) {
      const range = calendarRange("day", "Europe/Stockholm", date);
      expect(Date.parse(range.endAt) - Date.parse(range.startAt)).toBe(
        hours * 3_600_000,
      );
    }
  });

  it("converts local times using the account zone and optional reason", () => {
    expect(
      parseDowntimeMessage(
        equipmentId,
        "2030-01-15 08:00\n2030-01-15 16:00\nТО",
        "Europe/Moscow",
      ),
    ).toEqual({
      action: "unavailability-create",
      equipmentId,
      startAt: "2030-01-15T08:00:00.000+03:00",
      endAt: "2030-01-15T16:00:00.000+03:00",
      timeZone: "Europe/Moscow",
      reason: "ТО",
    });
    expect(
      parseDowntimeMessage(
        equipmentId,
        "2030-01-15T08:00\n2030-01-15T16:00",
        "Europe/Stockholm",
      ),
    ).toMatchObject({
      startAt: "2030-01-15T08:00:00.000+01:00",
      endAt: "2030-01-15T16:00:00.000+01:00",
    });
  });

  it("rejects malformed, reversed, excessive and ambiguous local input", () => {
    for (const value of [
      "2030-01-15T08:00Z\n2030-01-15T16:00Z",
      "2030-01-15T16:00\n2030-01-15T08:00",
      "2030-01-15T08:00\n2030-01-15T16:00\na\nb",
      `2030-01-15T08:00\n2030-01-15T16:00\n${"x".repeat(201)}`,
      "2026-03-29T02:30\n2026-03-29T04:30",
      "2026-10-25T02:30\n2026-10-25T04:30",
    ]) {
      expect(
        parseDowntimeMessage(equipmentId, value, "Europe/Stockholm"),
      ).toBeNull();
    }
  });
});
