"use client";

import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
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

type Status = "ACTIVE" | "MAINTENANCE" | "ARCHIVED";
const savedOutput = z.strictObject({ outcome: z.literal("saved") });

export function EquipmentStatusActions({
  locale,
  equipmentId,
  status,
  categoryActive,
}: {
  locale: Locale;
  equipmentId: string;
  status: Status;
  categoryActive: boolean;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const busy = useRef(false);
  const [target, setTarget] = useState<Status | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const labels = {
    ACTIVE: t.equipmentStatusActivate,
    MAINTENANCE: t.equipmentStatusMaintenance,
    ARCHIVED: t.equipmentStatusArchive,
  };
  const hints = {
    ACTIVE: t.equipmentActivateHint,
    MAINTENANCE: t.equipmentMaintenanceHint,
    ARCHIVED: t.equipmentArchiveHint,
  };

  function choose(next: Status, element: HTMLButtonElement) {
    trigger.current = element;
    setError("");
    setTarget(next);
  }

  async function save() {
    if (!target || busy.current || saved) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await requestFleet({
        action: "equipment-status",
        equipmentId,
        status: target,
      });
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 429 ? auth.limited : t.equipmentStatusFailed,
        );
        router.refresh();
        return;
      }
      savedOutput.parse(await response.json());
      setSaved(true);
      setTarget(null);
      router.refresh();
    } catch {
      setError(t.equipmentStatusFailed);
      router.refresh();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if (status === "ARCHIVED") return null;
  const next = status === "ACTIVE" ? "MAINTENANCE" : "ACTIVE";
  return (
    <>
      {saved ? (
        <p role="status">{t.equipmentStatusSaved}</p>
      ) : (
        <>
          <Button
            variant="outline"
            disabled={next === "ACTIVE" && !categoryActive}
            onClick={(event) => choose(next, event.currentTarget)}
          >
            {labels[next]}
          </Button>
          <Button
            variant="outline"
            onClick={(event) => choose("ARCHIVED", event.currentTarget)}
          >
            {t.equipmentStatusArchive}
          </Button>
        </>
      )}
      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !busy.current) setTarget(null);
        }}
      >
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
          {target && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {target === "ARCHIVED"
                    ? t.equipmentArchiveTitle
                    : labels[target]}
                </DialogTitle>
                <DialogDescription>{hints[target]}</DialogDescription>
              </DialogHeader>
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={() => setTarget(null)}
                >
                  {auth.cancelAction}
                </Button>
                <Button
                  variant={target === "ARCHIVED" ? "destructive" : "default"}
                  disabled={pending}
                  onClick={() => void save()}
                >
                  {pending ? auth.submitting : labels[target]}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
