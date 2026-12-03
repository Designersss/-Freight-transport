"use client";

import {
  DOCUMENT_MAX_BYTES,
  type DocumentSubject,
  documentCommandInput,
  documentDownloadInput,
  type documentOutput,
  documentSavedOutput,
  documentUploadInput,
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
  DialogTrigger,
  Field,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { Temporal } from "temporal-polyfill";
import type { z } from "zod";
import { DetailField, DetailSection, DetailStatus } from "./detail-page";

type Document = z.infer<typeof documentOutput>;
type Kind = Document["kind"];
type Values = {
  title: string;
  number: string;
  issuedOn: string;
  expiresOn: string;
  file: FileList;
};

const subscribeHydration = () => () => undefined;

function requestDocument(path: "" | "/upload" | "/download", body: unknown) {
  return fetch(`/api/auth/documents${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(path ? 45_000 : 25_000),
    body: JSON.stringify(body),
  });
}

function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Cannot read file"));
    reader.onabort = () => reject(new Error("File read aborted"));
    reader.onload = () => {
      const result = reader.result;
      const prefix = `data:${file.type};base64,`;
      if (typeof result === "string" && result.startsWith(prefix)) {
        resolve(result.slice(prefix.length));
      } else {
        reject(new Error("Invalid file encoding"));
      }
    };
    reader.readAsDataURL(file);
  });
}

function DocumentMutation({
  locale,
  subject,
  item,
  action,
}: {
  locale: Locale;
  subject: DocumentSubject;
  item: Document | null;
  action: "create" | "replace" | "archive";
}) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const id = useId();
  const ready = useSyncExternalStore(
    subscribeHydration,
    () => true,
    () => false,
  );
  const kinds: Kind[] =
    subject.kind === "driver"
      ? ["DOCUMENT"]
      : subject.kind === "maintenance"
        ? ["PHOTO", "RECEIPT"]
        : ["DOCUMENT", "PHOTO"];
  const initialKind = item?.kind ?? kinds[0] ?? "DOCUMENT";
  const [kind, setKind] = useState<Kind>(initialKind);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false);
  const requestId = useRef<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<Values>();
  const label =
    action === "create"
      ? subject.kind === "maintenance"
        ? t.documentsAttachments
        : t.documentsUpload
      : action === "replace"
        ? t.documentsReplace
        : t.documentsArchive;
  const hint =
    action === "archive"
      ? t.documentsArchiveHint
      : action === "replace"
        ? t.documentsReplaceHint
        : t.documentsUploadHint;
  const labels = {
    DOCUMENT: t.documentsDocument,
    PHOTO: t.documentsPhoto,
    RECEIPT: t.documentsReceipt,
  };

  function resetForm() {
    reset({
      title: item?.title ?? "",
      number: item?.documentNumber ?? "",
      issuedOn: item?.issuedOn ?? "",
      expiresOn: item?.expiresOn ?? "",
    });
    setKind(initialKind);
    setError("");
    setUncertain(false);
    requestId.current = null;
  }

  async function submit(values: Values) {
    if (busy.current || saved || uncertain || !ready) return;
    busy.current = true;
    setError("");
    try {
      let response: Response;
      let expected: string;
      if (action === "archive") {
        if (!item) return;
        expected = item.id;
        const command = documentCommandInput.parse({
          action: "archive",
          id: item.id,
          subject,
        });
        response = await requestDocument("", command);
      } else {
        const file = values.file?.[0];
        if (
          !file ||
          file.size < 1 ||
          file.size > DOCUMENT_MAX_BYTES ||
          !["application/pdf", "image/jpeg", "image/png"].includes(file.type) ||
          (kind === "PHOTO" && file.type === "application/pdf")
        ) {
          setError(t.documentsInvalidFile);
          return;
        }
        requestId.current ??= crypto.randomUUID();
        expected = requestId.current;
        const metadata =
          kind === "DOCUMENT"
            ? {
                kind,
                title: values.title,
                documentNumber: values.number,
                issuedOn: values.issuedOn,
                ...(values.expiresOn ? { expiresOn: values.expiresOn } : {}),
              }
            : { kind, title: values.title };
        const parsed = documentUploadInput.safeParse({
          id: expected,
          subject,
          metadata,
          contentType: file.type,
          base64: await encodeFile(file),
          ...(action === "replace" && item ? { replacesId: item.id } : {}),
        });
        if (!parsed.success) {
          setError(t.documentsInvalid);
          return;
        }
        response = await requestDocument("/upload", parsed.data);
      }
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        if (response.status === 409 || response.status >= 500) {
          setUncertain(true);
        }
        setError(
          response.status === 409
            ? t.documentsConflict
            : response.status === 403
              ? t.companyDenied
              : response.status === 429
                ? auth.limited
                : response.status === 400 || response.status === 413
                  ? t.documentsInvalid
                  : t.documentsSaveFailed,
        );
        return;
      }
      const result = documentSavedOutput.parse(await response.json());
      if (result.id !== expected) throw new Error("Unexpected document ID");
      requestId.current = null;
      setSaved(action !== "create");
      setOpen(false);
      router.refresh();
    } catch {
      setUncertain(true);
      setError(t.documentsSaveFailed);
    } finally {
      busy.current = false;
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (busy.current) return;
        if (value && !uncertain) resetForm();
        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant={action === "create" ? "default" : "outline"}
          disabled={!ready || saved}
          className="h-auto min-h-9 whitespace-normal"
        >
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={messages[locale].common.close}
        closeDisabled={isSubmitting}
        onEscapeKeyDown={(event) => {
          if (busy.current) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy.current) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {item && `${item.title}. `}
            {hint}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit(submit)} className="flex flex-col gap-4">
          {action !== "archive" && (
            <fieldset
              disabled={isSubmitting || saved || uncertain}
              className="flex min-w-0 flex-col gap-3"
            >
              <FieldSet>
                <FieldLegend variant="label">{t.documentsKind}</FieldLegend>
                <div className="flex flex-wrap gap-2">
                  {kinds.map((value) => (
                    <Button
                      key={value}
                      type="button"
                      variant={kind === value ? "default" : "outline"}
                      aria-pressed={kind === value}
                      disabled={action === "replace"}
                      onClick={() => setKind(value)}
                    >
                      {labels[value]}
                    </Button>
                  ))}
                </div>
              </FieldSet>
              <Field>
                <FieldLabel htmlFor={`${id}-title`}>
                  {t.documentsName}
                </FieldLabel>
                <Input
                  id={`${id}-title`}
                  required
                  maxLength={200}
                  {...register("title")}
                />
              </Field>
              {kind === "DOCUMENT" && (
                <>
                  <Field>
                    <FieldLabel htmlFor={`${id}-number`}>
                      {t.documentsNumber}
                    </FieldLabel>
                    <Input
                      id={`${id}-number`}
                      required
                      maxLength={120}
                      {...register("number")}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-issued`}>
                      {t.documentsIssued}
                    </FieldLabel>
                    <Input
                      id={`${id}-issued`}
                      type="date"
                      required
                      {...register("issuedOn")}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-expires`}>
                      {t.documentsExpires}
                    </FieldLabel>
                    <Input
                      id={`${id}-expires`}
                      type="date"
                      {...register("expiresOn")}
                    />
                  </Field>
                </>
              )}
              <Field>
                <FieldLabel htmlFor={`${id}-file`}>
                  {t.documentsFile}
                </FieldLabel>
                <Input
                  id={`${id}-file`}
                  type="file"
                  required
                  accept={
                    kind === "PHOTO"
                      ? "image/jpeg,image/png"
                      : "application/pdf,image/jpeg,image/png"
                  }
                  aria-describedby={`${id}-file-hint`}
                  {...register("file")}
                />
                <p
                  id={`${id}-file-hint`}
                  className="text-muted-foreground text-xs"
                >
                  {t.documentsFileHint}
                </p>
              </Field>
            </fieldset>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => {
                setOpen(false);
                if (uncertain) router.refresh();
              }}
            >
              {auth.cancelAction}
            </Button>
            {uncertain ? (
              <Button type="button" onClick={() => window.location.reload()}>
                {t.documentsRefresh}
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={isSubmitting || saved}
                variant={action === "archive" ? "destructive" : "default"}
              >
                {isSubmitting
                  ? auth.submitting
                  : action === "archive"
                    ? t.documentsArchive
                    : t.equipmentSave}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DownloadDocument({
  locale,
  item,
}: {
  locale: Locale;
  item: Document;
}) {
  const t = messages[locale].workspace;
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const response = await requestDocument(
        "/download",
        documentDownloadInput.parse({ id: item.id }),
      );
      if (response.status === 401) {
        router.replace("/login", { locale });
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 403 || response.status === 404
            ? t.companyDenied
            : response.status === 429
              ? messages[locale].auth.limited
              : t.documentsDownloadFailed,
        );
        return;
      }
      const blob = await response.blob();
      if (blob.type !== item.contentType || blob.size !== item.byteSize) {
        throw new Error("Unexpected document file");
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
        anchor.download = `document.${suffix}`;
        anchor.rel = "noopener noreferrer";
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    } catch {
      setError(t.documentsDownloadFailed);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <div className="flex flex-col gap-2">
      <Button variant="secondary" disabled={pending} onClick={download}>
        {pending ? messages[locale].auth.submitting : t.documentsDownload}
      </Button>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export function DocumentList({
  locale,
  subject,
  canWrite,
  items,
}: {
  locale: Locale;
  subject: DocumentSubject;
  canWrite: boolean;
  items: Document[];
}) {
  const t = messages[locale].workspace;
  const router = useRouter();
  const labels = {
    DOCUMENT: t.documentsDocument,
    PHOTO: t.documentsPhoto,
    RECEIPT: t.documentsReceipt,
  };
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const dateOnly = (value: string) =>
    date.format(new Date(`${value}T00:00:00.000Z`));
  return (
    <DetailSection
      title={
        subject.kind === "maintenance"
          ? t.documentsAttachments
          : t.documentsTitle
      }
      action={
        canWrite ? (
          <DocumentMutation
            locale={locale}
            subject={subject}
            item={null}
            action="create"
          />
        ) : null
      }
    >
      {!canWrite && (
        <p className="text-muted-foreground text-xs">{t.documentsReadOnly}</p>
      )}
      <div>
        <Button variant="outline" onClick={() => router.refresh()}>
          {t.documentsRefresh}
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="text-muted-foreground">{t.documentsEmpty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => {
            const today = Temporal.Now.plainDateISO(item.timeZone).toString();
            const expired = item.expiresOn && item.expiresOn < today;
            const expiresToday = item.expiresOn === today;
            const status = item.archivedAt
              ? t.driverEquipmentArchived
              : expired
                ? t.documentsExpired
                : expiresToday
                  ? t.documentsExpiresToday
                  : null;
            return (
              <li key={item.id} className="flex min-w-0 flex-col gap-3 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="font-semibold">{item.title}</p>
                    <p className="text-muted-foreground text-xs">
                      {labels[item.kind]}
                    </p>
                  </div>
                  {status && <DetailStatus label={status} />}
                </div>
                <dl className="grid gap-3 sm:grid-cols-2">
                  {item.kind === "DOCUMENT" && (
                    <>
                      <DetailField label={t.documentsNumber}>
                        {item.documentNumber ?? t.maintenanceNotRecorded}
                      </DetailField>
                      <DetailField label={t.documentsIssued}>
                        {item.issuedOn
                          ? dateOnly(item.issuedOn)
                          : t.maintenanceNotRecorded}
                      </DetailField>
                      <DetailField label={t.documentsExpires}>
                        {item.expiresOn
                          ? dateOnly(item.expiresOn)
                          : t.documentsNoExpiry}
                      </DetailField>
                    </>
                  )}
                  <DetailField label={t.documentsUploaded}>
                    {new Intl.DateTimeFormat(locale, {
                      dateStyle: "medium",
                      timeZone: item.timeZone,
                    }).format(new Date(item.createdAt))}
                  </DetailField>
                </dl>
                <div className="flex flex-wrap items-start gap-2">
                  <DownloadDocument locale={locale} item={item} />
                  {canWrite && !item.archivedAt && (
                    <>
                      <DocumentMutation
                        locale={locale}
                        subject={subject}
                        item={item}
                        action="replace"
                      />
                      <DocumentMutation
                        locale={locale}
                        subject={subject}
                        item={item}
                        action="archive"
                      />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </DetailSection>
  );
}
