"use client";

import {
  DOCUMENT_MAX_BYTES,
  orderAttachmentCommandOutput,
  type orderAttachmentOutput,
  orderAttachmentSavedOutput,
  orderAttachmentUploadInput,
} from "@freight/auth/contracts";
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
  Input,
  Label,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { z } from "zod";
import { requestOrderAttachment } from "../../lib/order-attachment-request";
import { DetailSection } from "./detail-page";

type Attachment = z.infer<typeof orderAttachmentOutput>;
type Initial =
  | { kind: "allowed"; data: { outcome: "found"; items: Attachment[] } }
  | { kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable" };

function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Cannot read file"));
    reader.onabort = () => reject(new Error("File read aborted"));
    reader.onload = () => {
      const prefix = `data:${file.type};base64,`;
      if (
        typeof reader.result === "string" &&
        reader.result.startsWith(prefix)
      ) {
        resolve(reader.result.slice(prefix.length));
      } else {
        reject(new Error("Invalid file encoding"));
      }
    };
    reader.readAsDataURL(file);
  });
}

export function OrderAttachments({
  locale,
  orderId,
  initial,
}: {
  locale: Locale;
  orderId: string;
  initial: Initial;
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const fieldId = useId();
  const input = useRef<HTMLInputElement>(null);
  const sectionFocus = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  const uploadId = useRef<string | null>(null);
  const [items, setItems] = useState<Attachment[] | null>(
    initial.kind === "allowed" ? initial.data.items : null,
  );
  const [blocked, setBlocked] = useState(
    initial.kind === "anonymous" ||
      initial.kind === "denied" ||
      initial.kind === "missing",
  );
  const [error, setError] = useState(
    initial.kind === "limited"
      ? auth.limited
      : initial.kind === "unavailable"
        ? t.orderAttachmentsFailed
        : "",
  );
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [selected, setSelected] = useState<File | null>(null);
  const [removing, setRemoving] = useState<Attachment | null>(null);

  const serverVersion =
    initial.kind === "allowed"
      ? JSON.stringify(initial.data.items)
      : initial.kind;
  const [previousVersion, setPreviousVersion] = useState(serverVersion);
  const serverDenied =
    initial.kind === "anonymous" ||
    initial.kind === "denied" ||
    initial.kind === "missing";

  if (previousVersion !== serverVersion) {
    setPreviousVersion(serverVersion);
    if (!pending) {
      setItems(initial.kind === "allowed" ? initial.data.items : null);
      setBlocked(serverDenied);
    }
  }

  useEffect(() => {
    if (serverDenied) active.current?.abort();
  }, [serverDenied]);

  useEffect(() => {
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  function start() {
    if (active.current || blocked || serverDenied) return null;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    setAnnouncement("");
    return controller;
  }

  function finish(controller: AbortController) {
    if (active.current === controller) {
      active.current = null;
      setPending(false);
    }
  }

  function rejected(response: Response, fallback: string) {
    if (response.ok) return false;
    if (response.status === 401) {
      setItems(null);
      setBlocked(true);
      router.replace("/login", { locale });
    } else if (response.status === 403 || response.status === 404) {
      setItems(null);
      setBlocked(true);
      setRemoving(null);
    } else {
      setError(response.status === 429 ? auth.limited : fallback);
    }
    return true;
  }

  async function load(controller: AbortController) {
    const response = await requestOrderAttachment(
      { operation: "command", body: { action: "list", orderId } },
      controller.signal,
    );
    if (controller.signal.aborted) return false;
    if (rejected(response, t.orderAttachmentsFailed)) return false;
    const result = orderAttachmentCommandOutput.parse(await response.json());
    if (controller.signal.aborted) return false;
    if (result.outcome !== "found")
      throw new Error("Unexpected attachment list");
    setItems(result.items);
    if (result.items.some((item) => item.id === uploadId.current)) {
      uploadId.current = null;
      setSelected(null);
      if (input.current) input.current.value = "";
    }
    setUncertain(false);
    return true;
  }

  async function refresh() {
    const controller = start();
    if (!controller) return;
    try {
      await load(controller);
    } catch {
      if (!controller.signal.aborted) setError(t.orderAttachmentsFailed);
    } finally {
      finish(controller);
    }
  }

  async function upload() {
    if (!selected || uncertain || !items || items.length >= 10) return;
    const controller = start();
    if (!controller) return;
    let sent = false;
    try {
      uploadId.current ??= crypto.randomUUID();
      const parsed = orderAttachmentUploadInput.safeParse({
        orderId,
        id: uploadId.current,
        fileName: selected.name,
        contentType: selected.type,
        base64: await encodeFile(selected),
      });
      if (controller.signal.aborted) return;
      if (!parsed.success) {
        setError(t.documentsInvalidFile);
        return;
      }
      sent = true;
      const response = await requestOrderAttachment(
        { operation: "upload", body: parsed.data },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (response.status === 409 || response.status >= 500) setUncertain(true);
      if (rejected(response, t.orderAttachmentUncertain)) return;
      const saved = orderAttachmentSavedOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      if (saved.id !== parsed.data.id)
        throw new Error("Unexpected attachment ID");
      uploadId.current = null;
      setSelected(null);
      if (input.current) input.current.value = "";
      setUncertain(true);
      if (await load(controller)) setAnnouncement(t.orderAttachmentSaved);
    } catch {
      if (!controller.signal.aborted) {
        setUncertain(sent);
        setError(sent ? t.orderAttachmentUncertain : t.documentsInvalidFile);
      }
    } finally {
      finish(controller);
    }
  }

  async function download(item: Attachment) {
    const controller = start();
    if (!controller) return;
    try {
      const response = await requestOrderAttachment(
        { operation: "download", body: { orderId, id: item.id } },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (rejected(response, t.documentsDownloadFailed)) return;
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      if (blob.type !== item.contentType || blob.size !== item.byteSize) {
        throw new Error("Unexpected attachment file");
      }
      const suffix = {
        "application/pdf": "pdf",
        "image/jpeg": "jpg",
        "image/png": "png",
      }[item.contentType];
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `attachment.${suffix}`;
        anchor.rel = "noopener noreferrer";
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    } catch {
      if (!controller.signal.aborted) setError(t.documentsDownloadFailed);
    } finally {
      finish(controller);
    }
  }

  async function remove() {
    if (!removing) return;
    const item = removing;
    const controller = start();
    if (!controller) return;
    try {
      const response = await requestOrderAttachment(
        {
          operation: "command",
          body: { action: "remove", orderId, id: item.id },
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (rejected(response, t.orderAttachmentUncertain)) return;
      const result = orderAttachmentCommandOutput.parse(await response.json());
      if (controller.signal.aborted) return;
      if (result.outcome !== "removed" || result.id !== item.id) {
        throw new Error("Unexpected attachment removal");
      }
      setRemoving(null);
      setItems(
        (previous) => previous?.filter((value) => value.id !== item.id) ?? null,
      );
      setUncertain(true);
      if (await load(controller)) setAnnouncement(t.orderAttachmentRemoved);
    } catch {
      if (!controller.signal.aborted) setError(t.orderAttachmentUncertain);
    } finally {
      finish(controller);
    }
  }

  const full = (items?.length ?? 0) >= 10;

  return (
    <DetailSection title={t.orderAttachments}>
      <div
        ref={sectionFocus}
        tabIndex={-1}
        className="flex min-w-0 flex-col gap-3"
      >
        {blocked || serverDenied ? (
          <Alert variant="destructive">
            <AlertDescription>{t.orderMissing}</AlertDescription>
          </Alert>
        ) : (
          <>
            <p className="text-muted-foreground text-xs">
              {t.orderAttachmentsHint}
            </p>
            {items && (
              <>
                <form
                  className="flex min-w-0 flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void upload();
                  }}
                >
                  <Label htmlFor={fieldId}>{t.documentsFile}</Label>
                  <Input
                    ref={input}
                    id={fieldId}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    disabled={pending || uncertain || full}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0] ?? null;
                      uploadId.current = null;
                      setError("");
                      if (
                        file &&
                        (file.size < 1 ||
                          file.size > DOCUMENT_MAX_BYTES ||
                          ![
                            "application/pdf",
                            "image/jpeg",
                            "image/png",
                          ].includes(file.type))
                      ) {
                        event.currentTarget.value = "";
                        setSelected(null);
                        setError(t.documentsInvalidFile);
                      } else {
                        setSelected(file);
                      }
                    }}
                  />
                  <Button
                    type="submit"
                    className="self-start"
                    disabled={!selected || pending || uncertain || full}
                  >
                    {t.orderAttachmentAdd}
                  </Button>
                  {full && (
                    <p className="text-muted-foreground">
                      {t.orderAttachmentLimit}
                    </p>
                  )}
                </form>
                {items.length === 0 ? (
                  <p className="text-muted-foreground">
                    {t.orderAttachmentsEmpty}
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {items.map((item) => (
                      <li
                        key={item.id}
                        className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
                      >
                        <div className="min-w-0 flex-[1_1_10rem]">
                          <p className="font-medium [overflow-wrap:anywhere]">
                            {item.fileName}
                          </p>
                          <p className="text-muted-foreground text-xs tabular-nums">
                            {new Intl.NumberFormat(locale, {
                              style: "unit",
                              unit: "byte",
                            }).format(item.byteSize)}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={pending || uncertain}
                            onClick={() => void download(item)}
                          >
                            {t.documentsDownload}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={pending || uncertain}
                            onClick={() => setRemoving(item)}
                          >
                            {t.orderAttachmentRemove}
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            {error && !removing && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button
              type="button"
              variant="outline"
              className="self-start"
              disabled={pending}
              onClick={() => void refresh()}
            >
              {t.documentsRefresh}
            </Button>
            <p role="status" className="text-muted-foreground text-xs">
              {pending ? t.orderAttachmentPending : announcement}
            </p>
          </>
        )}
      </div>
      <Dialog
        open={removing !== null && !serverDenied && !blocked}
        onOpenChange={(open) => {
          if (!open && !active.current) setRemoving(null);
        }}
      >
        <DialogContent
          closeLabel={messages[locale].common.close}
          closeDisabled={pending}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            sectionFocus.current?.focus();
          }}
          onEscapeKeyDown={(event) => {
            if (active.current) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (active.current) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.orderAttachmentRemove}</DialogTitle>
            <DialogDescription>
              {removing?.fileName}. {t.orderAttachmentRemoveHint}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setRemoving(null)}
            >
              {auth.cancelAction}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() => void remove()}
            >
              {pending ? auth.submitting : t.orderAttachmentRemove}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DetailSection>
  );
}
