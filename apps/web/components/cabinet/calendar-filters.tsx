"use client";

import { type Locale, messages } from "@freight/i18n";
import { Button, Input, WorkspaceIcon } from "@freight/ui";
import { Link, useRouter } from "@freight/ui/navigation";

type FilterOption = {
  label: string;
  kind?: string;
  count: number;
  selected: boolean;
  href: string;
};

export function CalendarFilters({
  locale,
  search,
  href,
  resetHref,
  total,
  shown,
  partial,
  options,
}: {
  locale: Locale;
  search: string;
  href: string;
  resetHref: string;
  total: number;
  shown: number;
  partial: boolean;
  options: FilterOption[];
}) {
  const t = messages[locale].workspace;
  const router = useRouter();
  return (
    <>
      <section
        aria-label={t.calendarSummary}
        className="space-y-3 rounded-xl border border-transparent bg-card p-3"
      >
        <h2 className="font-semibold">{t.calendarSummary}</h2>
        <dl className="grid grid-cols-2 gap-2">
          {[
            { label: t.calendarTotalEvents, value: total },
            { label: t.calendarShownEvents, value: shown },
          ].map(({ label, value }) => (
            <div key={label} className="min-w-0 rounded-lg bg-muted p-2">
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="mt-1 font-semibold text-xl tabular-nums">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        {partial && (
          <p className="text-muted-foreground text-xs">{t.calendarPartial}</p>
        )}
      </section>
      <section
        aria-label={t.calendarFilters}
        className="flex min-w-0 flex-col gap-3 rounded-xl border border-transparent bg-card p-3"
      >
        <h2 className="font-semibold">{t.calendarFilters}</h2>
        <form
          key={search}
          className="flex min-w-0 flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const value = new FormData(event.currentTarget).get("q");
            const params = new URLSearchParams(href.split("?")[1]);
            if (typeof value === "string" && value.trim()) {
              params.set("q", value.trim().slice(0, 100));
            } else {
              params.delete("q");
            }
            router.push(`/calendar?${params}`, { scroll: false });
          }}
        >
          <Input
            type="search"
            name="q"
            aria-label={t.calendarSearch}
            placeholder={t.calendarSearch}
            defaultValue={search}
            maxLength={100}
          />
          <Button type="submit" variant="outline">
            {t.calendarSearchAction}
          </Button>
        </form>
        <div className="flex flex-col gap-1">
          {options.map((option) => (
            <Button
              key={option.label}
              asChild
              variant={option.selected ? "secondary" : "ghost"}
              className="h-auto min-h-9 min-w-0 justify-between whitespace-normal text-left"
            >
              <Link
                href={option.href}
                prefetch={false}
                scroll={false}
                aria-current={option.selected ? "true" : undefined}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {option.kind && (
                    <span
                      aria-hidden="true"
                      className="orvano-calendar-kind size-3 shrink-0 rounded-sm"
                      data-event-kind={option.kind}
                    />
                  )}
                  <span className="min-w-0">{option.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1 tabular-nums">
                  {option.count}
                  {option.selected && <WorkspaceIcon name="check" />}
                </span>
              </Link>
            </Button>
          ))}
        </div>
        <Button
          asChild
          variant="outline"
          className="h-auto min-h-9 whitespace-normal"
        >
          <Link href={resetHref} prefetch={false} scroll={false}>
            {t.calendarResetEvents}
          </Link>
        </Button>
      </section>
    </>
  );
}
