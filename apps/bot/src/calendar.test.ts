import { describe, expect, it } from "vitest";
import { calendarRange, parseDowntimeMessage } from "./calendar.js";

const equipmentId = "1b7a89d1-1b4a-4a76-8a5a-548744bcac44";

describe("Telegram calendar input", () => {
  it("uses UTC Monday and calendar-month boundaries", () => {
    const date = new Date("2030-01-02T18:20:00Z");
    expect(calendarRange("week", date)).toMatchObject({
      startAt: "2029-12-31T00:00:00.000Z",
      endAt: "2030-01-07T00:00:00.000Z",
    });
    expect(
      calendarRange("month", new Date("2032-02-29T23:59:00Z")),
    ).toMatchObject({
      startAt: "2032-02-01T00:00:00.000Z",
      endAt: "2032-03-01T00:00:00.000Z",
    });
  });
  it("preserves explicit offset and optional reason", () => {
    expect(
      parseDowntimeMessage(
        equipmentId,
        "2030-01-15T08:00+03:00\n2030-01-15T16:00+03:00\nEurope/Moscow\nТО",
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
        "2030-01-15T08:00Z\n2030-01-15T16:00Z\nUTC",
      ),
    ).not.toHaveProperty("reason");
  });
  it("rejects malformed, reversed and excessive input", () => {
    for (const value of [
      "2030-01-15T08:00\n2030-01-15T16:00\nUTC",
      "2030-01-15T16:00Z\n2030-01-15T08:00Z\nUTC",
      "2030-01-15T08:00Z\n2030-01-15T16:00Z\nUTC\na\nb",
      `2030-01-15T08:00Z\n2030-01-15T16:00Z\nUTC\n${"x".repeat(201)}`,
    ]) {
      expect(parseDowntimeMessage(equipmentId, value)).toBeNull();
    }
  });
});
