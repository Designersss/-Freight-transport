"use client";

import { type Locale, messages } from "@freight/i18n";
import { Button, WorkspaceIcon } from "@freight/ui";
import { type ReactNode, useId, useState } from "react";

export function CalendarSidebar({
  locale,
  active,
  children,
}: {
  locale: Locale;
  active: boolean;
  children: ReactNode;
}) {
  const t = messages[locale].workspace;
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <aside className="flex min-w-0 flex-col gap-3">
      <Button
        variant="outline"
        className="h-auto min-h-9 w-full justify-between whitespace-normal xl:hidden"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="flex min-w-0 items-center gap-2">
          <WorkspaceIcon name="calendar" />
          {t.calendarPanel}
        </span>
        {active && <span className="text-xs">{t.calendarFiltersActive}</span>}
        <span
          className={
            open
              ? "rotate-180 motion-safe:transition-transform"
              : "motion-safe:transition-transform"
          }
        >
          <WorkspaceIcon name="chevronDown" />
        </span>
      </Button>
      <div
        id={id}
        className={
          open
            ? "flex min-w-0 flex-col gap-3"
            : "hidden min-w-0 flex-col gap-3 xl:flex"
        }
      >
        {children}
      </div>
    </aside>
  );
}
