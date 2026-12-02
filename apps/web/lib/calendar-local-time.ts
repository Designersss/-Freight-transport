import { Temporal } from "temporal-polyfill";

export function calendarLocalInstant(local: string, timeZone: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ||
    !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timeZone) ||
    timeZone.length > 100
  ) {
    return null;
  }
  try {
    return Temporal.ZonedDateTime.from(`${local}[${timeZone}]`, {
      disambiguation: "reject",
      overflow: "reject",
    }).toString({
      timeZoneName: "never",
      calendarName: "never",
      fractionalSecondDigits: 3,
    });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
