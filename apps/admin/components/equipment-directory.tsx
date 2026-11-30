"use client";

import {
  equipmentCategoryAdminInput,
  equipmentCategoryAdminOutput,
  type equipmentCategoryOutput,
} from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  FieldLabel,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@freight/ui";
import { Pencil, Plus, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";

type Category = z.infer<typeof equipmentCategoryOutput>;
type Command = z.infer<typeof equipmentCategoryAdminInput>;
type Output = z.infer<typeof equipmentCategoryAdminOutput>;
type Page = Extract<Output, { outcome: "page" }>;
type Failure =
  | "invalid"
  | "conflict"
  | "missing"
  | "denied"
  | "limited"
  | "failure";
type Result = { ok: true; data: Output } | { ok: false; failure: Failure };

async function requestCategory(
  command: Command,
  signal?: AbortSignal,
): Promise<Result> {
  const parsed = equipmentCategoryAdminInput.safeParse(command);
  if (!parsed.success) return { ok: false, failure: "invalid" };
  try {
    const response = await fetch("/api/auth/equipment-categories", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(parsed.data),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(25000)])
        : AbortSignal.timeout(25000),
    });
    if (!response.ok) {
      const failure =
        response.status === 401 || response.status === 403
          ? "denied"
          : response.status === 409
            ? "conflict"
            : response.status === 404
              ? "missing"
              : response.status === 429
                ? "limited"
                : response.status === 400
                  ? "invalid"
                  : "failure";
      return { ok: false, failure };
    }
    const data = equipmentCategoryAdminOutput.parse(await response.json());
    if ((command.action === "search") !== (data.outcome === "page"))
      return { ok: false, failure: "failure" };
    return { ok: true, data };
  } catch {
    return { ok: false, failure: "failure" };
  }
}

type Names = Pick<Category, "nameRu" | "nameEn">;
type Editor = { kind: "create" } | { kind: "rename"; category: Category };

export function EquipmentDirectory({ locale }: { locale: Locale }) {
  const t = messages[locale].admin.equipment;
  const [page, setPage] = useState<Page | null>(null);
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState({ query: "", offset: 0 });
  const [pending, setPending] = useState(true);
  const [failure, setFailure] = useState<Failure | "">("");
  const [saved, setSaved] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const locked = useRef(true);
  const addButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const editorTrigger = useRef<HTMLButtonElement | null>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<Names>({ defaultValues: { nameRu: "", nameEn: "" } });

  useEffect(() => {
    const controller = new AbortController();
    void requestCategory(
      { action: "search", query: "", offset: 0 },
      controller.signal,
    ).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok && result.data.outcome === "page") setPage(result.data);
      else setFailure(result.ok ? "failure" : result.failure);
      locked.current = false;
      setPending(false);
    });
    return () => controller.abort();
  }, []);

  function restoreEditorFocus() {
    const trigger = editorTrigger.current;
    editorTrigger.current = null;
    if (trigger?.isConnected && !trigger.disabled) trigger.focus();
    else if (addButton.current && !addButton.current.disabled)
      addButton.current.focus();
    else searchInput.current?.focus();
  }

  function showFailure(value: Failure) {
    setFailure(value);
    if (value === "denied") {
      setPage(null);
      setEditorOpen(false);
      setEditor(null);
    }
  }

  async function load(next: typeof applied, clearOnFailure = false) {
    const result = await requestCategory({ action: "search", ...next });
    if (result.ok && result.data.outcome === "page") {
      setPage(result.data);
      setApplied(next);
    } else {
      if (clearOnFailure) setPage(null);
      showFailure(result.ok ? "failure" : result.failure);
    }
  }

  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    setFailure("");
    setSaved(false);
    try {
      await task();
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  function openEditor(next: Editor, trigger: HTMLButtonElement) {
    editorTrigger.current = trigger;
    reset(
      next.kind === "rename"
        ? {
            nameRu: next.category.nameRu,
            nameEn: next.category.nameEn,
          }
        : { nameRu: "", nameEn: "" },
    );
    setEditor(next);
    setEditorOpen(true);
    setSaved(false);
    setFailure("");
  }

  function closeEditor() {
    setEditorOpen(false);
  }

  async function mutate(command: Command) {
    await run(async () => {
      const result = await requestCategory(command);
      if (!result.ok || result.data.outcome !== "saved") {
        showFailure(result.ok ? "failure" : result.failure);
        return;
      }
      setSaved(true);
      await load(applied, true);
      if (editorOpen) closeEditor();
    });
  }

  async function submit(names: Names) {
    if (!editorOpen || !editor) return;
    const command: Command =
      editor.kind === "create"
        ? { action: "create", ...names }
        : { action: "rename", id: editor.category.id, ...names };
    const parsed = equipmentCategoryAdminInput.safeParse(command);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "nameRu" || field === "nameEn")
          setError(field, { message: t.invalid });
      }
      return;
    }
    await mutate(parsed.data);
  }

  return (
    <section className="flex flex-col gap-3" aria-label={t.title}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form
          className="flex min-w-0 flex-1 flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => load({ query, offset: 0 }));
          }}
        >
          <Field className="max-w-sm min-w-0 flex-1">
            <FieldLabel htmlFor="equipment-search">{t.search}</FieldLabel>
            <Input
              id="equipment-search"
              ref={searchInput}
              value={query}
              maxLength={100}
              onChange={(event) => setQuery(event.target.value)}
            />
          </Field>
          <Button
            type="submit"
            variant="outline"
            disabled={pending || editorOpen}
          >
            <Search aria-hidden="true" />
            {t.searchAction}
          </Button>
        </form>
        <Button
          ref={addButton}
          disabled={pending || editorOpen || !page}
          onClick={(event) =>
            openEditor({ kind: "create" }, event.currentTarget)
          }
        >
          <Plus aria-hidden="true" />
          {t.add}
        </Button>
      </div>
      {failure && !editorOpen && (
        <Alert variant="destructive">
          <AlertDescription>{t[failure]}</AlertDescription>
        </Alert>
      )}
      {saved && (
        <p role="status" className="text-muted-foreground">
          {t.saved}
        </p>
      )}
      <Dialog
        open={editorOpen}
        onOpenChange={(open) => {
          if (!open && !locked.current) closeEditor();
        }}
      >
        {editor && (
          <DialogContent
            aria-describedby={undefined}
            closeLabel={messages[locale].common.close}
            closeDisabled={pending}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              editorHeading.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              restoreEditorFocus();
            }}
            onPointerDownOutside={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              if (locked.current) event.preventDefault();
            }}
          >
            <DialogHeader>
              <DialogTitle ref={editorHeading} tabIndex={-1}>
                {editor.kind === "create" ? t.add : t.edit}
              </DialogTitle>
            </DialogHeader>
            {failure && editorOpen && (
              <Alert variant="destructive" className="mb-3">
                <AlertDescription>{t[failure]}</AlertDescription>
              </Alert>
            )}
            <form
              noValidate
              onSubmit={handleSubmit(submit)}
              className="flex flex-col gap-3"
            >
              <div className="grid gap-3">
                {(["nameRu", "nameEn"] as const).map((field) => (
                  <Field key={field} data-invalid={Boolean(errors[field])}>
                    <FieldLabel htmlFor={field}>{t[field]}</FieldLabel>
                    <Input
                      id={field}
                      maxLength={120}
                      disabled={pending}
                      aria-invalid={Boolean(errors[field])}
                      aria-describedby={
                        errors[field] ? `${field}-error` : undefined
                      }
                      {...register(field)}
                    />
                    <FieldError id={`${field}-error`}>
                      {errors[field]?.message}
                    </FieldError>
                  </Field>
                ))}
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={pending}
                  onClick={closeEditor}
                >
                  {t.cancel}
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending ? t.saving : t.save}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
      <Card className="gap-0 py-0">
        <div aria-busy={pending}>
          {page ? (
            <Table aria-label={t.title} className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[45%] whitespace-normal">
                    {locale === "ru" ? t.nameRu : t.nameEn}
                  </TableHead>
                  <TableHead className="hidden sm:table-cell whitespace-normal">
                    {locale === "ru" ? t.nameEn : t.nameRu}
                  </TableHead>
                  <TableHead className="w-[34%] sm:w-36">{t.status}</TableHead>
                  <TableHead className="w-12 sm:w-20">
                    <span className="sr-only">{t.actions}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.items.map((category) => {
                  const name =
                    locale === "ru" ? category.nameRu : category.nameEn;
                  const other =
                    locale === "ru" ? category.nameEn : category.nameRu;
                  return (
                    <TableRow key={category.id}>
                      <TableCell className="whitespace-normal break-words">
                        <span className="font-medium">{name}</span>
                        <span className="block text-xs text-muted-foreground sm:hidden">
                          {other}
                        </span>
                      </TableCell>
                      <TableCell className="hidden whitespace-normal break-words text-muted-foreground sm:table-cell">
                        {other}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant={category.active ? "default" : "outline"}
                          size="sm"
                          role="switch"
                          aria-checked={category.active}
                          aria-label={`${t.status}: ${name}`}
                          className="h-auto min-h-8 max-w-full whitespace-normal text-left"
                          disabled={pending || editorOpen}
                          onClick={() =>
                            void mutate({
                              action: "set-active",
                              id: category.id,
                              active: !category.active,
                            })
                          }
                        >
                          {category.active ? t.active : t.inactive}
                        </Button>
                      </TableCell>
                      <TableCell className="px-1 sm:px-3">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`${t.edit}: ${name}`}
                          disabled={pending || editorOpen}
                          onClick={(event) =>
                            openEditor(
                              { kind: "rename", category },
                              event.currentTarget,
                            )
                          }
                        >
                          <Pencil aria-hidden="true" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!page.items.length && (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="py-8 text-center text-muted-foreground"
                    >
                      {t.empty}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          ) : (
            <div className="p-6 text-center">
              {pending ? (
                <p role="status">{t.loading}</p>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => void run(() => load(applied))}
                >
                  {t.retry}
                </Button>
              )}
            </div>
          )}
        </div>
        {page && (page.hasMore || applied.offset > 0) && (
          <div className="flex justify-end gap-2 border-t border-border p-3">
            <Button
              variant="outline"
              disabled={pending || editorOpen || applied.offset === 0}
              onClick={() =>
                void run(() =>
                  load({
                    ...applied,
                    offset: Math.max(0, applied.offset - 100),
                  }),
                )
              }
            >
              {t.previous}
            </Button>
            <Button
              variant="outline"
              disabled={
                pending ||
                editorOpen ||
                !page.hasMore ||
                applied.offset >= 10000
              }
              onClick={() =>
                void run(() =>
                  load({ ...applied, offset: applied.offset + 100 }),
                )
              }
            >
              {t.next}
            </Button>
          </div>
        )}
      </Card>
    </section>
  );
}
