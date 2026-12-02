import { type Locale, messages } from "@freight/i18n";
import { Button, WorkspaceIcon } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type {
  CalendarPeriod,
  readCalendarRange,
} from "../../lib/calendar-range";

export function CalendarToolbar({
  locale,
  range,
  href,
  timeZone,
}: {
  locale: Locale;
  range: ReturnType<typeof readCalendarRange>;
  href: (date?: string, period?: CalendarPeriod) => string;
  timeZone: string;
}) {
  const t = messages[locale].workspace;
  const formatter = new Intl.DateTimeFormat(
    locale === "ru" ? "ru-RU" : "en-GB",
    { dateStyle: "medium", timeZone },
  );
  const labels = {
    day: t.calendarDay,
    week: t.calendarWeek,
    month: t.calendarMonth,
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-transparent bg-card p-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button asChild size="icon" variant="ghost">
          <Link
            href={href(range.previous)}
            prefetch={false}
            aria-label={t.calendarPrevious}
          >
            <WorkspaceIcon name="chevronLeft" />
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={href(range.today)} prefetch={false}>
            {t.calendarToday}
          </Link>
        </Button>
        <Button asChild size="icon" variant="ghost">
          <Link
            href={href(range.next)}
            prefetch={false}
            aria-label={t.calendarNext}
          >
            <WorkspaceIcon name="chevronRight" />
          </Link>
        </Button>
        <div className="min-w-0 basis-full space-y-1 sm:basis-auto">
          <h2 className="font-semibold">
            {formatter.formatRange(
              new Date(range.startAt),
              new Date(range.lastDay),
            )}
          </h2>
          <p className="text-muted-foreground text-xs">
            {t.calendarPeriodZone} {timeZone}
          </p>
        </div>
      </div>
      <div className="grid w-full grid-cols-3 gap-1 rounded-lg bg-muted p-1 sm:w-auto">
        {(["day", "week", "month"] as const).map((period) => (
          <Button
            asChild
            key={period}
            size="sm"
            className="min-w-0 px-2"
            variant={range.period === period ? "default" : "ghost"}
          >
            <Link
              href={href(range.date, period)}
              prefetch={false}
              aria-current={range.period === period ? "page" : undefined}
            >
              {labels[period]}
            </Link>
          </Button>
        ))}
      </div>
    </div>
  );
}
