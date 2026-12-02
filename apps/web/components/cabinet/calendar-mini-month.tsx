"use client";

import type { Locale } from "@freight/i18n";
import { CalendarMonth } from "@freight/ui/components/calendar";
import { useRouter } from "@freight/ui/navigation";

export function CalendarMiniMonth({
  locale,
  date,
  today,
  href,
}: {
  locale: Locale;
  date: string;
  today: string;
  href: string;
}) {
  const router = useRouter();
  return (
    <CalendarMonth
      locale={locale}
      date={date}
      today={today}
      onSelect={(next) => {
        if (next === date) return;
        const params = new URLSearchParams(href.split("?")[1]);
        params.set("date", next);
        params.set("offset", "0");
        router.push(`/calendar?${params}`, { scroll: false });
      }}
    />
  );
}
