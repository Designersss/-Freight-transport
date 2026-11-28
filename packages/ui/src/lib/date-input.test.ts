import { describe, expect, it } from "vitest";
import {
  dateDraftFromInput,
  dateDraftIso,
  dateDraftLocale,
  dateDraftText,
  formatDateInput,
  formatDateTyping,
  parseDateInput,
} from "./date-input";

describe("date-only input", () => {
  it("roundtrips localized and ISO dates without a time zone", () => {
    expect(parseDateInput("29.02.2000", "ru")).toBe("2000-02-29");
    expect(parseDateInput("02/29/2000", "en")).toBe("2000-02-29");
    expect(parseDateInput("2000-02-29", "ru")).toBe("2000-02-29");
    expect(formatDateInput("2000-02-29", "ru")).toBe("29.02.2000");
    expect(formatDateInput("2000-02-29", "en")).toBe("02/29/2000");
    expect(parseDateInput("01.01.0001", "ru")).toBe("0001-01-01");
  });

  it("formats digits without weakening calendar validation", () => {
    expect(formatDateTyping("1", "ru")).toBe("1");
    expect(formatDateTyping("15", "ru")).toBe("15");
    expect(formatDateTyping("150", "ru")).toBe("15.0");
    expect(formatDateTyping("15051998", "ru")).toBe("15.05.1998");
    expect(formatDateTyping("05151998", "en")).toBe("05/15/1998");
    expect(formatDateTyping("1998-05-15", "ru")).toBe("15.05.1998");
    expect(formatDateTyping("1998-05-15", "en")).toBe("05/15/1998");
    expect(formatDateTyping("15.05.", "ru")).toBe("15.05");
    expect(formatDateTyping("", "ru")).toBe("");
    expect(parseDateInput(formatDateTyping("31042000", "ru"), "ru")).toBeNull();
  });

  it("rejects incomplete, impossible and ambiguous dates", () => {
    for (const value of [
      "",
      "29.02.",
      "29.02.1900",
      "31.04.2000",
      "00.01.2000",
      "01.13.2000",
      "01.01.0000",
      "2000-02-30",
      "2000-01-01T00:00:00Z",
    ]) {
      expect(parseDateInput(value, "ru")).toBeNull();
    }
    expect(parseDateInput("29/02/2000", "en")).toBeNull();
    expect(parseDateInput("02/29/2000", "ru")).toBeNull();
  });

  it("preserves complete and unfinished dates across locale changes", () => {
    const complete = dateDraftFromInput("03.04.2000", "ru");
    expect(dateDraftText(complete, "en")).toBe("04/03/2000");
    expect(dateDraftIso(complete)).toBe("2000-04-03");

    const partial = dateDraftFromInput("03.04", "ru");
    expect(dateDraftText(partial, "en")).toBe("03.04");
    expect(dateDraftLocale(partial, "en")).toBe("ru");
    expect(dateDraftIso(partial)).toBe("");
    expect(dateDraftFromInput("", "ru")).toBe("");
  });
});
