"use client";

import { type Locale, messages } from "@freight/i18n";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  WorkspaceIcon,
} from "@freight/ui";
import { type RefObject, useRef, useState } from "react";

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
  const selecting = useRef(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          aria-label={label}
          variant="ghost"
          size="icon"
        >
          <WorkspaceIcon name="more" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={label}
        className="flex w-56 flex-col gap-1 p-1"
        onCloseAutoFocus={(event) => {
          if (selecting.current) {
            event.preventDefault();
            selecting.current = false;
          }
        }}
      >
        {items.map((item) => (
          <Button
            key={item.label}
            variant="ghost"
            className="h-auto min-h-9 justify-start whitespace-normal text-left"
            disabled={item.disabled}
            onClick={() => {
              selecting.current = true;
              setOpen(false);
              item.onSelect();
            }}
          >
            {item.label}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
