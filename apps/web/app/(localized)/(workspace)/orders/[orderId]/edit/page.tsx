import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../../components/cabinet/detail-page";
import { OrderReadError } from "../../../../../../components/cabinet/order-display";
import { OrderForm } from "../../../../../../components/cabinet/order-form";
import {
  readWorkspaceOrder,
  readWorkspaceOrderDraft,
} from "../../../../../../lib/order-access";
import {
  orderFormValues,
  restoreOrderDraft,
} from "../../../../../../lib/order-form-values";
import { readWorkspaceAccess } from "../../../../../../lib/workspace-access";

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
  const access = await readWorkspaceOrder(orderId);
  if (session.kind === "anonymous" || access.kind === "anonymous")
    redirect("/login");
  const href = `/orders/${encodeURIComponent(orderId)}`;
  if (access.kind === "allowed" && access.data.order.archivedAt) {
    redirect(href);
  }
  const draft =
    access.kind === "allowed" && access.data.order.status === "DRAFT"
      ? await readWorkspaceOrderDraft(orderId)
      : null;
  if (draft?.kind === "anonymous") redirect("/login");
  return (
    <DetailPage locale={locale} backHref={href} title={t.orderEdit}>
      {access.kind === "allowed" && session.kind === "allowed" ? (
        access.data.order.status === "DRAFT" ? (
          draft?.kind === "allowed" &&
          draft.data.revision === access.data.order.revision &&
          draft.data.source === access.data.order.source &&
          draft.data.id === access.data.order.id ? (
            <OrderForm
              key={draft.data.revision}
              locale={locale}
              source={draft.data.source}
              order={access.data.order}
              initial={
                draft.data.snapshot
                  ? restoreOrderDraft(draft.data.snapshot)
                  : orderFormValues(
                      new Date().toISOString(),
                      session.profile.timeZone,
                      access.data.order,
                    )
              }
            />
          ) : (
            <OrderReadError
              locale={locale}
              kind={
                draft && draft.kind !== "allowed" ? draft.kind : "unavailable"
              }
              href={`${href}/edit`}
            />
          )
        ) : (
          <Alert variant="destructive">
            <AlertDescription>{t.orderEditUnavailable}</AlertDescription>
          </Alert>
        )
      ) : (
        <OrderReadError
          locale={locale}
          kind={access.kind === "allowed" ? "unavailable" : access.kind}
          href={`${href}/edit`}
        />
      )}
    </DetailPage>
  );
}
