import type {
  orderLabelsOutput,
  orderListOutput,
} from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import {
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
import { DetailRelation } from "./detail-page";
import { OrderStatus, orderDate, orderMoney } from "./order-display";
import { OrderLabelBadges } from "./order-label-badges";
import { OrderLabelFilter } from "./order-label-filter";

type Filter = "DRAFT" | "SUBMITTED" | undefined;

export function OrderList({
  locale,
  page,
  offset,
  status,
  labelId,
  catalog,
  dispatcher,
  timeZone,
}: {
  locale: Locale;
  page: z.infer<typeof orderListOutput>;
  offset: number;
  status: Filter;
  labelId: string | undefined;
  catalog: z.infer<typeof orderLabelsOutput>["items"] | null;
  dispatcher: boolean;
  timeZone: string;
}) {
  const t = messages[locale].workspace;
  const filters = [
    { status: undefined, label: t.orderAll },
    { status: "DRAFT" as const, label: t.orderDrafts },
    { status: "SUBMITTED" as const, label: t.orderSubmittedFilter },
  ];
  function href(
    next: number,
    filter: Filter,
    label: string | null | undefined = labelId,
  ) {
    const query = new URLSearchParams();
    if (filter) query.set("status", filter);
    if (label) query.set("labelId", label);
    if (next) query.set("offset", String(next));
    return query.size ? `/orders?${query}` : "/orders";
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="movaro-workspace-tabs">
        {filters.map((filter) => (
          <Button
            key={filter.label}
            asChild
            variant="ghost"
            data-active={status === filter.status}
            aria-current={status === filter.status ? "page" : undefined}
          >
            <Link href={href(0, filter.status)} prefetch={false}>
              {filter.label}
            </Link>
          </Button>
        ))}
      </div>
      <OrderLabelFilter
        locale={locale}
        catalog={catalog}
        labelId={labelId}
        clearHref={href(0, status, null)}
        status={status}
      />
      {page.items.length === 0 ? (
        <p className="movaro-workspace-empty text-muted-foreground">
          {status || labelId
            ? t.orderFilterEmpty
            : dispatcher
              ? t.requestEmpty
              : t.orderEmpty}
        </p>
      ) : (
        <>
          <div className="orvano-desktop-list">
            <Table className="movaro-workspace-flat-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t.orderAddress}</TableHead>
                  <TableHead>{t.orderPositions}</TableHead>
                  <TableHead>{t.orderPlanTotal}</TableHead>
                  <TableHead>{t.orderCreated}</TableHead>
                  <TableHead>{t.equipmentStatus}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.items.map((order) => (
                  <TableRow key={order.id} data-row-link="">
                    <TableCell className="min-w-0 whitespace-normal">
                      <Link
                        href={`/orders/${order.id}`}
                        prefetch={false}
                        data-row-link-target=""
                        className="font-semibold [overflow-wrap:anywhere]"
                      >
                        {order.address ?? t.orderNotSpecified}
                      </Link>
                      {order.region && (
                        <p className="text-muted-foreground text-xs">
                          {order.region.name}
                        </p>
                      )}
                      <OrderLabelBadges labels={order.labels} />
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {order.status === "DRAFT" && order.lineCount === 0
                        ? t.orderNotSpecified
                        : order.lineCount}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {orderMoney(locale, order.plannedTotalRub)}
                    </TableCell>
                    <TableCell>
                      {orderDate(locale, order.createdAt, timeZone)}
                    </TableCell>
                    <TableCell>
                      <OrderStatus locale={locale} order={order} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className="orvano-detail-relations orvano-mobile-list divide-y divide-border rounded-xl bg-card p-2">
            {page.items.map((order) => (
              <DetailRelation
                key={order.id}
                title={order.address ?? t.orderNotSpecified}
                href={`/orders/${order.id}`}
                emblem={<WorkspaceIcon name="requests" />}
                detail={
                  <>
                    {order.region?.name ?? t.orderNotSpecified}
                    <p className="tabular-nums">
                      {orderMoney(locale, order.plannedTotalRub)}
                    </p>
                    <OrderLabelBadges labels={order.labels} />
                  </>
                }
                status={<OrderStatus locale={locale} order={order} />}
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
                <Link href={href(offset - 50, status)} prefetch={false}>
                  {t.driverPrevious}
                </Link>
              </Button>
            )}
            {page.hasMore && offset < 10000 && (
              <Button asChild variant="outline">
                <Link href={href(offset + 50, status)} prefetch={false}>
                  {t.driverNext}
                </Link>
              </Button>
            )}
          </div>
          {page.hasMore && offset >= 10000 && (
            <p className="text-muted-foreground">{t.orderLimit}</p>
          )}
        </div>
      )}
    </div>
  );
}
