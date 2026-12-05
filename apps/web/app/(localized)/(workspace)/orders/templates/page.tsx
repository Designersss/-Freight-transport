import { isLocale, messages } from "@freight/i18n";
import { Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../components/cabinet/detail-page";
import {
  OrderReadError,
  orderDate,
} from "../../../../../components/cabinet/order-display";
import { OrderTemplateActions } from "../../../../../components/cabinet/order-template-actions";
import { readWorkspaceOrderTemplates } from "../../../../../lib/order-access";
import {
  readFleetPageOffset,
  readWorkspaceAccess,
} from "../../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const session = await readWorkspaceAccess();
  if (session.kind === "anonymous") redirect("/login");
  const offset = readFleetPageOffset((await searchParams).offset);
  const access = await readWorkspaceOrderTemplates(offset);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <DetailPage
      locale={locale}
      title={t.orderTemplates}
      backHref="/orders"
      subtitle={t.orderTemplateListHint}
    >
      {access.kind === "allowed" && session.kind === "allowed" ? (
        <>
          {access.data.items.length ? (
            <ul className="flex flex-col gap-2">
              {access.data.items.map((template) => (
                <li
                  key={`${template.id}:${template.revision}`}
                  className="flex min-w-0 flex-col gap-3 rounded-xl bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <h2 className="font-semibold [overflow-wrap:anywhere]">
                      {template.name}
                    </h2>
                    <p className="text-muted-foreground text-xs">
                      {t.orderUpdated}:{" "}
                      {orderDate(
                        locale,
                        template.updatedAt,
                        session.profile.timeZone,
                      )}
                    </p>
                  </div>
                  <OrderTemplateActions
                    locale={locale}
                    template={template}
                    source={
                      session.profile.role === "COMPANY_OWNER"
                        ? "COMPANY"
                        : "MARKETPLACE"
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{t.orderTemplatesEmpty}</p>
          )}
          {(offset > 0 || access.data.hasMore) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-muted-foreground text-xs">
                {t.driverPage} {offset / 50 + 1}
              </p>
              <div className="flex gap-2">
                {offset > 0 && (
                  <Button asChild variant="outline">
                    <Link
                      href={`/orders/templates?offset=${offset - 50}`}
                      prefetch={false}
                    >
                      {t.driverPrevious}
                    </Link>
                  </Button>
                )}
                {access.data.hasMore && offset < 10000 && (
                  <Button asChild variant="outline">
                    <Link
                      href={`/orders/templates?offset=${offset + 50}`}
                      prefetch={false}
                    >
                      {t.driverNext}
                    </Link>
                  </Button>
                )}
              </div>
              {access.data.hasMore && offset >= 10000 && <p>{t.orderLimit}</p>}
            </div>
          )}
        </>
      ) : (
        <OrderReadError
          locale={locale}
          kind={access.kind === "allowed" ? "unavailable" : access.kind}
          href={`/orders/templates?offset=${offset}`}
        />
      )}
    </DetailPage>
  );
}
