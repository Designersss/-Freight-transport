"use client";

import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useRef, useState } from "react";
import { z } from "zod";
import { requestFleet } from "../../lib/fleet-request";
import { DetailActionMenu } from "./detail-action-menu";

const savedOutput = z.strictObject({ outcome: z.literal("saved") });

export function EndDriverMembership({
  locale,
  driverUserId,
}: {
  locale: Locale;
  driverUserId: string;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const busy = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function remove() {
    if (busy.current || saved) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await requestFleet({
        action: "driver-end",
        driverUserId,
      });
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        setError(response.status === 429 ? auth.limited : t.driverRemoveFailed);
        router.refresh();
        return;
      }
      savedOutput.parse(await response.json());
      setSaved(true);
      setOpen(false);
      router.refresh();
    } catch {
      setError(t.driverRemoveFailed);
      router.refresh();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy.current) return;
        setOpen(value);
        if (value) setError("");
      }}
    >
      {saved ? (
        <p role="status">{t.driverRemoveDone}</p>
      ) : (
        <DetailActionMenu
          locale={locale}
          triggerRef={trigger}
          items={[
            {
              label: t.driverRemove,
              onSelect: () => {
                setError("");
                setOpen(true);
              },
            },
          ]}
        />
      )}
      <DialogContent
        closeLabel={messages[locale].common.close}
        closeDisabled={pending}
        onCloseAutoFocus={(event) => {
          if (trigger.current?.isConnected) {
            event.preventDefault();
            trigger.current.focus();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (busy.current) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy.current) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.driverRemoveTitle}</DialogTitle>
          <DialogDescription>{t.driverRemoveDescription}</DialogDescription>
        </DialogHeader>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={pending}>
              {auth.cancelAction}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() => void remove()}
          >
            {pending ? auth.submitting : t.driverRemove}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
