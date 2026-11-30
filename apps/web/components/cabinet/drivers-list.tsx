"use client";

import { fleetCommandInput, fleetCommandOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkspaceIcon,
} from "@freight/ui";
import { useRouter } from "@freight/ui/navigation";
import { useEffect, useState } from "react";
import { z } from "zod";

const pageSchema = z.strictObject({
  outcome: z.literal("found"),
  companyStatus: z.enum(["ACTIVE", "BLOCKED"]),
  hasMore: z.boolean(),
  items: z
    .array(
      z.strictObject({
        driverUserId: z.string(),
        joinedAt: z.iso.datetime(),
        endedAt: z.iso.datetime().nullable(),
        driver: z.strictObject({
          userId: z.string(),
          firstName: z.string(),
          lastName: z.string(),
          status: z.enum(["ACTIVE", "DEACTIVATED"]),
          user: z.strictObject({ username: z.string().nullable() }),
        }),
      }),
    )
    .max(50),
});

type Page = z.infer<typeof pageSchema>;

type Load =
  | { kind: "loading" }
  | { kind: "ready"; page: Page }
  | { kind: "error"; status: number };

export function DriversList({ locale }: { locale: Locale }) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const router = useRouter();
  const [requestKey, setRequestKey] = useState({ offset: 0, ended: false });
  const { offset, ended } = requestKey;
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const input = fleetCommandInput.parse({
          action: "driver-list",
          offset: requestKey.offset,
          ended: requestKey.ended,
        });
        const response = await fetch("/api/auth/fleet", {
          method: "POST",
          headers: { "content-type": "application/json" },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(25000),
          ]),
          body: JSON.stringify(input),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          router.replace("/login", { locale });
          return;
        }
        if (!response.ok) {
          setLoad({ kind: "error", status: response.status });
          return;
        }
        const raw: unknown = await response.json();
        if (controller.signal.aborted) return;
        const page = pageSchema.parse(fleetCommandOutput.parse(raw));
        setLoad({ kind: "ready", page });
      } catch {
        if (!controller.signal.aborted) setLoad({ kind: "error", status: 503 });
      }
    }
    void read();
    return () => controller.abort();
  }, [locale, requestKey, router]);

  function changePage(next: number) {
    setLoad({ kind: "loading" });
    setRequestKey({ offset: next, ended });
  }

  function changeArchive(next: boolean) {
    if (next === ended) return;
    setLoad({ kind: "loading" });
    setRequestKey({ offset: 0, ended: next });
  }

  const formatter = new Intl.DateTimeFormat(
    locale === "ru" ? "ru-RU" : "en-GB",
    {
      dateStyle: "medium",
      timeZone: "UTC",
    },
  );

  return (
    <div className="flex flex-col gap-4">
      <p className="-mt-2 text-muted-foreground">{t.driverListDescription}</p>
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant={ended ? "ghost" : "secondary"}
              aria-pressed={!ended}
              onClick={() => changeArchive(false)}
            >
              {t.driverCurrent}
            </Button>
            <Button
              variant={ended ? "secondary" : "ghost"}
              aria-pressed={ended}
              onClick={() => changeArchive(true)}
            >
              {t.driverArchive}
            </Button>
          </div>
          {load.kind === "loading" ? (
            <div role="status" className="flex flex-col gap-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-14 w-full" />
              <span className="sr-only">{auth.submitting}</span>
            </div>
          ) : load.kind === "error" ? (
            <div className="flex flex-col items-start gap-3">
              <Alert variant="destructive">
                <AlertDescription>
                  {load.status === 403
                    ? t.companyDenied
                    : load.status === 429
                      ? auth.limited
                      : t.driverLoadFailed}
                </AlertDescription>
              </Alert>
              <Button
                variant="outline"
                onClick={() => {
                  setLoad({ kind: "loading" });
                  setRequestKey({ offset, ended });
                }}
              >
                {locale === "ru" ? "Повторить" : "Try again"}
              </Button>
            </div>
          ) : (
            <>
              {load.page.companyStatus === "BLOCKED" && (
                <Alert variant="destructive">
                  <AlertDescription>{t.companyBlockedHint}</AlertDescription>
                </Alert>
              )}
              {load.page.items.length === 0 ? (
                <div className="movaro-workspace-empty">
                  <span className="movaro-workspace-metric-icon">
                    <WorkspaceIcon name="users" />
                  </span>
                  <p className="font-semibold">
                    {ended ? t.driverArchiveEmpty : t.driverEmpty}
                  </p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t.driverName}</TableHead>
                      <TableHead>{t.driverUsername}</TableHead>
                      <TableHead>{t.driverStatus}</TableHead>
                      <TableHead>{t.driverJoined}</TableHead>
                      {ended && <TableHead>{t.driverEnded}</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {load.page.items.map((item) => {
                      const { driver } = item;
                      const initials = (
                        (Array.from(driver.firstName)[0] ?? "") +
                        (Array.from(driver.lastName)[0] ?? "")
                      ).toUpperCase();
                      return (
                        <TableRow key={item.driverUserId}>
                          <TableCell>
                            <div className="flex items-center gap-3">
                              <span
                                className="movaro-workspace-avatar"
                                aria-hidden="true"
                              >
                                {initials}
                              </span>
                              <span className="font-semibold">
                                {driver.firstName} {driver.lastName}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {driver.user.username
                              ? `@${driver.user.username}`
                              : "—"}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                item.endedAt || driver.status !== "ACTIVE"
                                  ? "outline"
                                  : "secondary"
                              }
                            >
                              {item.endedAt
                                ? t.driverFormer
                                : driver.status === "ACTIVE"
                                  ? t.driverActive
                                  : t.driverInactive}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {formatter.format(new Date(item.joinedAt))}
                          </TableCell>
                          {ended && (
                            <TableCell>
                              {item.endedAt
                                ? formatter.format(new Date(item.endedAt))
                                : "—"}
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
              {(offset > 0 || load.page.hasMore) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-border border-t pt-3">
                  <p className="text-muted-foreground text-xs">
                    {t.driverPage} {offset / 50 + 1}
                  </p>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      disabled={offset === 0}
                      onClick={() => changePage(offset - 50)}
                    >
                      {t.driverPrevious}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!load.page.hasMore || offset >= 10000}
                      onClick={() => changePage(offset + 50)}
                    >
                      {t.driverNext}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
