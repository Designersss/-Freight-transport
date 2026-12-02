import type { fleetEquipmentListOutput } from "@freight/auth/contracts";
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

export function EquipmentList({
  locale,
  page,
  archived,
  offset,
}: {
  locale: Locale;
  page: z.infer<typeof fleetEquipmentListOutput>;
  archived: boolean;
  offset: number;
}) {
  const t = messages[locale].workspace;
  const status = {
    ACTIVE: t.driverEquipmentActive,
    MAINTENANCE: t.driverEquipmentMaintenance,
    ARCHIVED: t.driverEquipmentArchived,
  };
  function href(next: number) {
    return `/equipment?archived=${archived ? "1" : "0"}&offset=${next}`;
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="movaro-workspace-tabs">
        <Button
          asChild
          variant="ghost"
          data-active={!archived}
          aria-current={!archived ? "page" : undefined}
        >
          <Link href="/equipment" prefetch={false}>
            {t.equipmentCurrent}
          </Link>
        </Button>
        <Button
          asChild
          variant="ghost"
          data-active={archived}
          aria-current={archived ? "page" : undefined}
        >
          <Link href="/equipment?archived=1" prefetch={false}>
            {t.equipmentArchive}
          </Link>
        </Button>
      </div>
      {page.companyStatus === "BLOCKED" && (
        <Alert variant="destructive">
          <AlertDescription>{t.companyBlockedHint}</AlertDescription>
        </Alert>
      )}
      {page.items.length === 0 ? (
        <p className="movaro-workspace-empty text-muted-foreground">
          {archived ? t.equipmentArchiveEmpty : t.equipmentEmpty}
        </p>
      ) : (
        <>
          <div className="orvano-desktop-list">
            <Table className="movaro-workspace-flat-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t.equipmentName}</TableHead>
                  <TableHead>{t.equipmentCategory}</TableHead>
                  <TableHead>{t.equipmentNumber}</TableHead>
                  <TableHead>{t.equipmentStatus}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.items.map((item) => (
                  <TableRow key={item.id} data-row-link="">
                    <TableCell>
                      <Link
                        href={`/equipment/${item.id}`}
                        prefetch={false}
                        data-row-link-target=""
                        className="font-semibold"
                      >
                        {item.brand} {item.model}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {locale === "ru"
                        ? item.category.nameRu
                        : item.category.nameEn}
                    </TableCell>
                    <TableCell>{item.registrationNumber}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{status[item.status]}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="orvano-detail-relations orvano-mobile-list divide-y divide-border rounded-xl bg-card p-2">
            {page.items.map((item) => (
              <DetailRelation
                key={item.id}
                title={`${item.brand} ${item.model}`}
                emblem={<WorkspaceIcon name="equipment" />}
                href={`/equipment/${item.id}`}
                detail={
                  <>
                    {item.registrationNumber}  {"·"}
                    {locale === "ru"
                      ? item.category.nameRu
                      : item.category.nameEn}
                  </>
                }
                status={
                  <DetailStatus
                    label={status[item.status]}
                    active={item.status === "ACTIVE"}
                  />
                }
              />
            ))}
          </ul>
        </>
      )}
      {(offset > 0 || page.hasMore) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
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
  );
}
