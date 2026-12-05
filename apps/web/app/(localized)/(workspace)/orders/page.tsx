import { isLocale, messages } from "@freight/i18n";
import { Button, PageLayout } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { OrderReadError } from "../../../../components/cabinet/order-display";
import { OrderList } from "../../../../components/cabinet/order-list";
import {
  readWorkspaceOrderLabels,
  readWorkspaceOrders,
} from "../../../../lib/order-access";
import {
  readFleetPageOffset,
  readWorkspaceAccess,
} from "../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    offset?: string | string[];
    status?: string | string[];
    labelId?: string | string[];
    archived?: string | string[];
  }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const session = await readWorkspaceAccess();
  if (session.kind === "anonymous") redirect("/login");
  const dispatcher =
    session.kind === "allowed" && session.profile.role === "DISPATCHER";
  const query = await searchParams;
  const archived = query.archived === "true";
  const status =
    !archived && (query.status === "DRAFT" || query.status === "SUBMITTED")
      ? query.status
      : undefined;
  const offset = readFleetPageOffset(query.offset);
  const labelId =
    typeof query.labelId === "string" ? query.labelId.toLowerCase() : undefined;
  const [access, catalog] = await Promise.all([
    readWorkspaceOrders(offset, status, labelId, archived),
    readWorkspaceOrderLabels(),
  ]);
  if (access.kind === "anonymous" || catalog.kind === "anonymous")
    redirect("/login");
  const listHref = archived
    ? "/orders?archived=true"
    : status
      ? `/orders?status=${status}`
      : "/orders";
  return (
    <PageLayout title={dispatcher ? t.requests : t.orders}>
      {access.kind === "allowed" && session.kind === "allowed" ? (
        <div className="flex min-w-0 flex-col gap-6">
          <p className="-mt-2 text-muted-foreground">
            {archived
              ? t.orderArchiveDescription
              : dispatcher
                ? t.requestListDescription
                : t.orderListDescription}
          </p>
          {!archived && (
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link href="/orders/new" prefetch={false}>
                  {dispatcher ? t.requestCreate : t.orderCreate}
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/orders/templates" prefetch={false}>
                  {t.orderTemplates}
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/orders/series" prefetch={false}>
                  {t.orderSeries}
                </Link>
              </Button>
            </div>
          )}
          <OrderList
            locale={locale}
            page={access.data}
            offset={offset}
            status={status}
            archived={archived}
            labelId={labelId}
            catalog={catalog.kind === "allowed" ? catalog.data.items : null}
            dispatcher={dispatcher}
            timeZone={session.profile.timeZone}
          />
        </div>
      ) : labelId && access.kind === "missing" ? (
        <div className="flex flex-col gap-3">
          <p role="alert" className="text-muted-foreground">
            {t.orderLabelMissing}
          </p>
          <Button asChild variant="outline" className="self-start">
            <Link href={listHref} prefetch={false}>
              {t.orderLabelClearFilter}
            </Link>
          </Button>
        </div>
      ) : (
        <OrderReadError
          locale={locale}
          kind={access.kind === "allowed" ? "unavailable" : access.kind}
          href={listHref}
        />
      )}
    </PageLayout>
  );
}
