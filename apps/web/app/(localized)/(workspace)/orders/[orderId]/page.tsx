import { isLocale, messages } from "@freight/i18n";
import { Button, WorkspaceIcon } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  DetailField,
  DetailPage,
  DetailSection,
} from "../../../../../components/cabinet/detail-page";
import { OrderArchiveAction } from "../../../../../components/cabinet/order-archive-action";
import { OrderAttachments } from "../../../../../components/cabinet/order-attachments";
import {
  OrderReadError,
  OrderStatus,
  orderDate,
  orderMoney,
} from "../../../../../components/cabinet/order-display";
import { OrderDuplicateAction } from "../../../../../components/cabinet/order-duplicate-action";
import { OrderHistory } from "../../../../../components/cabinet/order-history";
import { OrderLabelBadges } from "../../../../../components/cabinet/order-label-badges";
import { OrderLabels } from "../../../../../components/cabinet/order-labels";
import { OrderNotes } from "../../../../../components/cabinet/order-notes";
import { OrderTemplateSaveAction } from "../../../../../components/cabinet/order-template-save-action";
import {
  readWorkspaceOrder,
  readWorkspaceOrderAttachments,
  readWorkspaceOrderHistory,
  readWorkspaceOrderNotes,
} from "../../../../../lib/order-access";
import { orderFormValues } from "../../../../../lib/order-form-values";
import { readWorkspaceAccess } from "../../../../../lib/workspace-access";

export default async function Page({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { orderId } = await params;
  const session = await readWorkspaceAccess();
  if (session.kind === "anonymous") redirect("/login");
  const access = await readWorkspaceOrder(orderId);
  if (access.kind === "anonymous") redirect("/login");
  if (access.kind !== "allowed" || session.kind !== "allowed") {
    return (
      <DetailPage locale={locale} backHref="/orders" title={t.orderCard}>
        <OrderReadError
          locale={locale}
          kind={access.kind === "allowed" ? "unavailable" : access.kind}
          href={`/orders/${encodeURIComponent(orderId)}`}
        />
      </DetailPage>
    );
  }
  const { order } = access.data;
  const [history, notes, attachments] = await Promise.all([
    readWorkspaceOrderHistory(order.id),
    readWorkspaceOrderNotes(order.id),
    readWorkspaceOrderAttachments(order.id),
  ]);
  if (
    history.kind === "anonymous" ||
    notes.kind === "anonymous" ||
    attachments.kind === "anonymous"
  ) {
    redirect("/login");
  }
  const historyVersion =
    history.kind === "allowed"
      ? (history.data.items[0]?.revision ?? "empty")
      : history.kind;
  const archived = order.archivedAt !== null;
  const partial = order.status === "DRAFT" && order.lines.length === 0;
  const title = order.source === "COMPANY" ? t.orderCard : t.requestCard;
  const zone = session.profile.timeZone;
  const tariffs = {
    HOUR: t.orderHour,
    SHIFT: t.orderShift,
    DAY: t.orderDay,
    TRIP: t.orderTrip,
    FIXED: t.orderFixed,
  };
  return (
    <DetailPage
      locale={locale}
      backHref={archived ? "/orders?archived=true" : "/orders"}
      title={order.address ?? title}
      subtitle={title}
      emblem={<WorkspaceIcon name="requests" />}
      status={<OrderStatus locale={locale} order={order} />}
      actions={
        <>
          {order.status === "DRAFT" && (
            <>
              {!archived && (
                <Button asChild variant="outline">
                  <Link href={`/orders/${order.id}/edit`} prefetch={false}>
                    {t.orderEdit}
                  </Link>
                </Button>
              )}
              <OrderArchiveAction
                key={`${order.id}:${order.revision}:${locale}`}
                locale={locale}
                orderId={order.id}
                revision={order.revision}
                archived={archived}
              />
            </>
          )}
          {!partial && (
            <OrderTemplateSaveAction
              locale={locale}
              snapshot={{
                ...orderFormValues(order.updatedAt, zone, order),
                version: 1,
              }}
            />
          )}
          <OrderDuplicateAction
            key={`${order.id}:${locale}`}
            locale={locale}
            orderId={order.id}
            revision={order.revision}
            source={order.source}
          />
        </>
      }
    >
      <DetailSection title={t.detailInformation}>
        <dl className="grid gap-3 sm:grid-cols-2">
          <DetailField label={t.orderRegion}>
            {order.region?.name ?? t.orderNotSpecified}
          </DetailField>
          <DetailField label={t.orderSchedule}>
            {order.sharedSchedule
              ? t.orderSharedSchedule
              : t.orderSeparateSchedule}
          </DetailField>
          <DetailField label={t.orderCreated}>
            {orderDate(locale, order.createdAt, zone)}
          </DetailField>
          <DetailField label={t.orderUpdated}>
            {orderDate(locale, order.updatedAt, zone)}
          </DetailField>
          {order.archivedAt && (
            <DetailField label={t.orderArchivedAt}>
              {orderDate(locale, order.archivedAt, zone)}
            </DetailField>
          )}
          {order.submittedAt && (
            <DetailField label={t.orderSubmittedAt}>
              {orderDate(locale, order.submittedAt, zone)}
            </DetailField>
          )}
          <DetailField label={t.orderPlanTotal}>
            <span className="tabular-nums">
              {orderMoney(locale, order.plannedTotalRub)}
            </span>
          </DetailField>
        </dl>
        {archived && (
          <p className="text-muted-foreground">{t.orderArchiveReadOnly}</p>
        )}
        {order.status === "SUBMITTED" && (
          <p className="text-muted-foreground">{t.orderSubmissionHint}</p>
        )}
      </DetailSection>
      {order.source === "COMPANY" && !partial && (
        <DetailSection title={t.orderContact}>
          <dl className="grid gap-3 sm:grid-cols-2">
            <DetailField label={t.orderContactName}>
              {order.contactName ?? t.orderNotSpecified}
            </DetailField>
            <DetailField label={t.orderContactPhone}>
              {order.contactPhone ?? t.orderNotSpecified}
            </DetailField>
            {order.contactComment && (
              <DetailField label={t.orderContactComment}>
                {order.contactComment}
              </DetailField>
            )}
          </dl>
        </DetailSection>
      )}
      <DetailSection title={t.orderPositions}>
        {partial && (
          <p className="text-muted-foreground">
            {archived ? t.orderArchiveDraftHint : t.orderDraftEditingHint}
          </p>
        )}
        <ul className="divide-y divide-border">
          {order.lines.map((line) => (
            <li key={line.id} className="flex min-w-0 flex-col gap-3 py-4">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold [overflow-wrap:anywhere]">
                  {line.position + 1}.{" "}
                  {locale === "ru"
                    ? line.category.nameRu
                    : line.category.nameEn}
                </h3>
                {!line.category.active && (
                  <p className="text-muted-foreground">
                    {t.orderInactiveCategory}
                  </p>
                )}
              </div>
              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <DetailField label={t.orderStart}>
                  {orderDate(locale, line.startAt, line.timeZone)}
                </DetailField>
                <DetailField label={t.orderEnd}>
                  {orderDate(locale, line.endAt, line.timeZone)}
                </DetailField>
                <DetailField label={messages[locale].auth.timeZone}>
                  {line.timeZone}
                </DetailField>
                <DetailField label={t.orderQuantity}>
                  {line.quantity}
                </DetailField>
                <DetailField label={t.orderTariff}>
                  {tariffs[line.unit]}
                </DetailField>
                <DetailField label={t.orderRate}>
                  {orderMoney(locale, line.rateRub)}
                </DetailField>
                {line.minimumMinutes !== null && (
                  <DetailField label={t.orderMinimumMinutes}>
                    {line.minimumMinutes}
                  </DetailField>
                )}
                {line.shiftMinutes !== null && (
                  <DetailField label={t.orderShiftMinutes}>
                    {line.shiftMinutes}
                  </DetailField>
                )}
                {line.tripsPerUnit !== null && (
                  <DetailField label={t.orderTripsPerUnit}>
                    {line.tripsPerUnit}
                  </DetailField>
                )}
                <DetailField label={t.orderDelivery}>
                  {orderMoney(locale, line.deliveryRub)}
                </DetailField>
                {line.idleHourlyRub !== null && (
                  <DetailField label={t.orderIdle}>
                    {orderMoney(locale, line.idleHourlyRub)}
                  </DetailField>
                )}
                {line.overtimeHourlyRub !== null && (
                  <DetailField label={t.orderOvertime}>
                    {orderMoney(locale, line.overtimeHourlyRub)}
                  </DetailField>
                )}
                <DetailField label={t.orderLineTotal}>
                  <span className="tabular-nums">
                    {orderMoney(locale, line.plannedTotalRub)}
                  </span>
                </DetailField>
              </dl>
            </li>
          ))}
        </ul>
      </DetailSection>
      {archived ? (
        <DetailSection title={t.orderLabels}>
          {order.labels.length ? (
            <OrderLabelBadges labels={order.labels} />
          ) : (
            <p className="text-muted-foreground">{t.orderLabelsEmpty}</p>
          )}
        </DetailSection>
      ) : (
        <OrderLabels
          key={`${order.id}:${locale}`}
          locale={locale}
          orderId={order.id}
          labels={order.labels}
        />
      )}
      <OrderNotes
        key={`notes:${order.id}:${locale}:${archived}`}
        readOnly={archived}
        locale={locale}
        orderId={order.id}
        timeZone={zone}
        initial={notes}
      />
      <OrderAttachments
        key={`attachments:${order.id}:${locale}:${archived}`}
        readOnly={archived}
        locale={locale}
        orderId={order.id}
        initial={attachments}
      />
      <OrderHistory
        key={`${order.id}:${order.revision}:${locale}:${historyVersion}`}
        locale={locale}
        orderId={order.id}
        source={order.source}
        timeZone={zone}
        initial={history}
      />
    </DetailPage>
  );
}
