"use client";

import { type Locale, messages } from "@freight/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  WorkspaceIcon,
} from "@freight/ui";
import { type RefObject, useEffect, useRef, useState } from "react";

type Action = {
  label: string;
  disabled?: boolean;
  onSelect: () => void;
};

export function DetailActionMenu({
  locale,
  items,
  triggerRef,
}: {
  locale: Locale;
  items: Action[];
  triggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const label = messages[locale].workspace.detailActions;
  const [open, setOpen] = useState(false);
  const [mobile, setMobile] = useState(false);
  const selected = useRef<(() => void) | null>(null);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 680px)");
    const sync = () => {
      setOpen(false);
      setMobile(query.matches);
    };
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);

  function closeAutoFocus(event: Event) {
    if (selected.current) {
      event.preventDefault();
      const action = selected.current;
      selected.current = null;
      action();
    }
  }

  const trigger = (
    <Button ref={triggerRef} aria-label={label} variant="ghost" size="icon">
      <WorkspaceIcon name="more" />
    </Button>
  );
  const buttons = items.map((item) => (
    <Button
      key={item.label}
      variant="ghost"
      className="h-auto min-h-9 justify-start whitespace-normal text-left"
      disabled={item.disabled}
      onClick={() => {
        selected.current = item.onSelect;
        setOpen(false);
      }}
    >
      {item.label}
    </Button>
  ));
  if (mobile) {
    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>{trigger}</DialogTrigger>
        <DialogContent
          closeLabel={messages[locale].common.close}
          aria-describedby={undefined}
          className="orvano-mobile-sheet"
          onCloseAutoFocus={closeAutoFocus}
        >
          <DialogTitle className="mb-3">{label}</DialogTitle>
          <div className="flex flex-col gap-1">{buttons}</div>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        className="flex w-56 flex-col gap-1 p-1"
        onCloseAutoFocus={closeAutoFocus}
      >
        {buttons}
      </PopoverContent>
    </Popover>
  );
}
