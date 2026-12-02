import type { fleetDriverListOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkspaceIcon,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import { DetailRelation, DetailStatus } from "./detail-page";

export function DriversList({
  locale,
  page,
  offset,
  ended,
}: {
  locale: Locale;
  page: z.infer<typeof fleetDriverListOutput>;
  offset: number;
  ended: boolean;
}) {
  const t = messages[locale].workspace;
  const formatter = new Intl.DateTimeFormat(
    locale === "ru" ? "ru-RU" : "en-GB",
    { dateStyle: "medium", timeZone: "UTC" },
  );
  function href(next: number) {
    return `/drivers?ended=${ended ? "1" : "0"}&offset=${next}`;
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="-mt-2 flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">{t.driverListDescription}</p>
        <Button asChild>
          <Link href="/drivers/invitations" prefetch={false}>
            {t.driverInvitations}
          </Link>
        </Button>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <div className="movaro-workspace-tabs">
          <Button
            asChild
            variant="ghost"
            aria-current={!ended ? "page" : undefined}
          >
            <Link href="/drivers" prefetch={false}>
              {t.driverCurrent}
            </Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            aria-current={ended ? "page" : undefined}
          >
            <Link href="/drivers?ended=1" prefetch={false}>
              {t.driverArchive}
            </Link>
          </Button>
        </div>
        {page.companyStatus === "BLOCKED" && (
          <Alert variant="destructive">
            <AlertDescription>{t.companyBlockedHint}</AlertDescription>
          </Alert>
        )}
        {page.items.length === 0 ? (
          <div className="movaro-workspace-empty">
            <span className="movaro-workspace-metric-icon">
              <WorkspaceIcon name="users" />
            </span>
            <p className="font-semibold">
              {ended ? t.driverArchiveEmpty : t.driverEmpty}
            </p>
          </div>
        ) : (
          <>
            <div className="orvano-desktop-list">
              <Table className="movaro-workspace-flat-table">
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
                  {page.items.map((item) => {
                    const { driver } = item;
                    const initials = (
                      (Array.from(driver.firstName)[0] ?? "") +
                      (Array.from(driver.lastName)[0] ?? "")
                    ).toUpperCase();
                    return (
                      <TableRow key={item.driverUserId} data-row-link="">
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <span
                              className="movaro-workspace-avatar"
                              aria-hidden="true"
                            >
                              {initials}
                            </span>
                            <Link
                              data-row-link-target=""
                              className="font-semibold"
                              href={`/drivers/${encodeURIComponent(item.driverUserId)}`}
                              prefetch={false}
                            >
                              {driver.firstName} {driver.lastName}
                            </Link>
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
            </div>
            <ul className="orvano-detail-relations orvano-mobile-list divide-y divide-border rounded-xl bg-card p-2">
              {page.items.map(({ driver, driverUserId, joinedAt, endedAt }) => (
                <DetailRelation
                  key={driverUserId}
                  title={`${driver.firstName} ${driver.lastName}`}
                  emblem={`${Array.from(driver.firstName)[0] ?? ""}${Array.from(driver.lastName)[0] ?? ""}`.toUpperCase()}
                  href={`/drivers/${encodeURIComponent(driverUserId)}`}
                  detail={
                    <>
                      {driver.user.username ? `@${driver.user.username}` : "—"}
                      <span className="block">
                        {t.driverJoined}: {formatter.format(new Date(joinedAt))}
                      </span>
                      {endedAt && (
                        <span className="block">
                          {t.driverEnded}: {formatter.format(new Date(endedAt))}
                        </span>
                      )}
                    </>
                  }
                  status={
                    <DetailStatus
                      label={
                        endedAt
                          ? t.driverFormer
                          : driver.status === "ACTIVE"
                            ? t.driverActive
                            : t.driverInactive
                      }
                      active={!endedAt && driver.status === "ACTIVE"}
                    />
                  }
                />
              ))}
            </ul>
          </>
        )}
        {(offset > 0 || page.hasMore) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-border border-t pt-3">
            <p className="text-muted-foreground text-xs">
              {t.driverPage} {offset / 50 + 1}
            </p>
            <div className="flex flex-wrap gap-2">
              {offset > 0 && (
                <Button asChild variant="outline">
                  <Link href={href(offset - 50)} prefetch={false}>
                    {t.driverPrevious}
                  </Link>
                </Button>
              )}
              {page.hasMore && offset < 10000 && (
                <Button asChild variant="outline">
                  <Link href={href(offset + 50)} prefetch={false}>
                    {t.driverNext}
                  </Link>
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
