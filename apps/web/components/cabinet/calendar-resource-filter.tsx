"use client";

import { type Locale, messages } from "@freight/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useState } from "react";
import { DriverPicker, EquipmentPicker } from "./driver-fleet-actions";

export function CalendarResourceFilter({
  locale,
  view,
  selected,
  label,
  href,
}: {
  locale: Locale;
  view: "equipment" | "drivers";
  selected: string;
  label: string;
  href: string;
}) {
  const t = messages[locale].workspace;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const title =
    view === "equipment" ? t.calendarChooseEquipment : t.calendarChooseDriver;
  function select(id: string) {
    if (!id) return;
    setOpen(false);
    router.push(`${href}&resource=${encodeURIComponent(id)}`);
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="h-auto min-h-9 min-w-0 max-w-full whitespace-normal text-left [overflow-wrap:anywhere]"
        >
          {label || title}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={messages[locale].common.close}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t.calendarFilterHint}</DialogDescription>
        </DialogHeader>
        {open &&
          (view === "equipment" ? (
            <EquipmentPicker
              locale={locale}
              assignedIds={[]}
              selected={selected}
              onSelect={select}
              calendar
            />
          ) : (
            <DriverPicker
              locale={locale}
              assignedIds={[]}
              selected={selected}
              onSelect={select}
              calendar
            />
          ))}
      </DialogContent>
    </Dialog>
  );
}
