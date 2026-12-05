import { isLocale, messages } from "@freight/i18n";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../components/cabinet/detail-page";
import { OrderReadError } from "../../../../../components/cabinet/order-display";
import { OrderForm } from "../../../../../components/cabinet/order-form";
import { orderFormValues } from "../../../../../lib/order-form-values";
import {
  readWorkspaceAccess,
  readWorkspaceCompany,
} from "../../../../../lib/workspace-access";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const session = await readWorkspaceAccess();
  if (session.kind === "anonymous") redirect("/login");
  const dispatcher =
    session.kind === "allowed" && session.profile.role === "DISPATCHER";
  const company =
    session.kind === "allowed" && session.profile.role === "COMPANY_OWNER"
      ? await readWorkspaceCompany()
      : null;
  if (company?.kind === "anonymous") redirect("/login");
  const allowed =
    session.kind === "allowed" &&
    (dispatcher ||
      (company?.kind === "allowed" && company.company.status === "ACTIVE"));
  return (
    <DetailPage
      locale={locale}
      backHref="/orders"
      title={dispatcher ? t.requestCreate : t.orderCreate}
    >
      {allowed ? (
        <OrderForm
          locale={locale}
          source={dispatcher ? "MARKETPLACE" : "COMPANY"}
          initial={orderFormValues(
            new Date().toISOString(),
            session.profile.timeZone,
          )}
        />
      ) : (
        <OrderReadError
          locale={locale}
          kind={
            session.kind !== "allowed"
              ? session.kind
              : company && company.kind !== "allowed"
                ? company.kind
                : "denied"
          }
          href="/orders/new"
        />
      )}
    </DetailPage>
  );
}
