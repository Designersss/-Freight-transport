import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../../components/cabinet/detail-page";
import { OrderReadError } from "../../../../../../components/cabinet/order-display";
import { OrderSeriesForm } from "../../../../../../components/cabinet/order-series-form";
import { readWorkspaceOrderSeriesTemplate } from "../../../../../../lib/order-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ templateId?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { templateId } = await searchParams;
  if (typeof templateId !== "string") redirect("/orders/templates");
  const access = await readWorkspaceOrderSeriesTemplate(templateId);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <DetailPage
      locale={locale}
      title={t.orderSeriesNew}
      backHref="/orders/templates"
      {...(access.kind === "allowed"
        ? { subtitle: access.data.template.name }
        : {})}
    >
      {access.kind === "allowed" ? (
        access.data.schedule ? (
          <OrderSeriesForm
            key={`${access.data.template.id}:${access.data.template.revision}`}
            locale={locale}
            mode="create"
            template={access.data.template}
            schedule={access.data.schedule}
          />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>
              {t.orderSeriesTemplateInvalid}
              <Button asChild variant="outline" className="mt-2">
                <Link href="/orders/templates" prefetch={false}>
                  {t.orderSeriesSelectTemplate}
                </Link>
              </Button>
            </AlertDescription>
          </Alert>
        )
      ) : (
        <OrderReadError
          locale={locale}
          kind={access.kind}
          href={`/orders/series/new?templateId=${encodeURIComponent(templateId)}`}
        />
      )}
    </DetailPage>
  );
}
