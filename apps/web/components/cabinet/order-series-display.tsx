import type { orderSeriesSummary } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import type { z } from "zod";
import { DetailStatus } from "./detail-page";

export type OrderSeries = z.infer<typeof orderSeriesSummary>;

export function seriesDate(locale: Locale, value: string | null) {
  return value
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(new Date(`${value}T00:00:00Z`))
    : messages[locale].workspace.orderNotSpecified;
}

export function weekdayLabel(locale: Locale, day: number) {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2024, 0, day)));
}

export function seriesFrequency(
  locale: Locale,
  series: Pick<OrderSeries, "frequency" | "weekdays" | "monthDay">,
) {
  const t = messages[locale].workspace;
  if (series.frequency === "DAILY") return t.orderSeriesDaily;
  if (series.frequency === "WEEKLY")
    return `${t.orderSeriesWeekly}: ${series.weekdays.map((day) => weekdayLabel(locale, day)).join(", ")}`;
  return `${t.orderSeriesMonthly}: ${series.monthDay}`;
}

export function SeriesStatus({
  locale,
  state,
}: {
  locale: Locale;
  state: OrderSeries["state"];
}) {
  const t = messages[locale].workspace;
  const labels = {
    ACTIVE: t.orderSeriesActive,
    PAUSED: t.orderSeriesPaused,
    STOPPED: t.orderSeriesStopped,
    FINISHED: t.orderSeriesFinished,
  };
  return <DetailStatus label={labels[state]} active={state === "ACTIVE"} />;
}
