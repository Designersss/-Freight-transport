import { evaluateMaintenanceReminder } from "@freight/database";
import { describe, expect, it } from "vitest";

describe("Maintenance reminder thresholds", () => {
  it("uses calendar days, including leap day and the seven-day default", () => {
    const evaluate = (today: string) =>
      evaluateMaintenanceReminder({
        kind: "date",
        dueDate: "2028-03-01",
        today,
      });
    expect(evaluate("2028-02-22")).toEqual({
      outcome: "evaluated",
      status: "ok",
      remaining: "8",
    });
    expect(evaluate("2028-02-23")).toEqual({
      outcome: "evaluated",
      status: "upcoming",
      remaining: "7",
    });
    expect(evaluate("2028-03-01")).toEqual({
      outcome: "evaluated",
      status: "due",
      remaining: "0",
    });
    expect(evaluate("2028-03-02")).toEqual({
      outcome: "evaluated",
      status: "due",
      remaining: "-1",
    });
    expect(evaluate("2028-02-30")).toEqual({ outcome: "invalid" });
  });

  it("uses exact decimals and distinguishes missing from zero", () => {
    const evaluate = (currentValue: string | null) =>
      evaluateMaintenanceReminder({
        kind: "engineHours",
        dueValue: "2500.30",
        warningValue: "50.20",
        currentValue,
      });
    expect(evaluate(null)).toEqual({ outcome: "unknown" });
    expect(evaluate("0")).toEqual({
      outcome: "evaluated",
      status: "ok",
      remaining: "2500.30",
    });
    expect(evaluate("2450.09")).toEqual({
      outcome: "evaluated",
      status: "ok",
      remaining: "50.21",
    });
    expect(evaluate("2450.10")).toEqual({
      outcome: "evaluated",
      status: "upcoming",
      remaining: "50.20",
    });
    expect(evaluate("2500.31")).toEqual({
      outcome: "evaluated",
      status: "due",
      remaining: "-0.01",
    });
    expect(evaluate("1.234")).toEqual({ outcome: "invalid" });
  });
});
