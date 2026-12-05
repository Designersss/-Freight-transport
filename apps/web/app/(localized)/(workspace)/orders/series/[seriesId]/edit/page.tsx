import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../../../components/cabinet/detail-page";
import { OrderReadError } from "../../../../../../../components/cabinet/order-display";
import { OrderSeriesForm } from "../../../../../../../components/cabinet/order-series-form";
import { readWorkspaceOrderOccurrences } from "../../../../../../../lib/order-access";

export default async function Page({
  params,
}: {
  params: Promise<{ seriesId: string }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { seriesId } = await params;
  const href = `/orders/series/${encodeURIComponent(seriesId)}`;
  const access = await readWorkspaceOrderOccurrences(seriesId, 0);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <DetailPage
      locale={locale}
      title={t.orderSeriesEdit}
      backHref={href}
      {...(access.kind === "allowed"
        ? { subtitle: access.data.series.name }
        : {})}
    >
      {access.kind === "allowed" ? (
        access.data.series.state === "ACTIVE" ||
        access.data.series.state === "PAUSED" ? (
          <OrderSeriesForm
            key={`${access.data.series.id}:${access.data.series.revision}`}
            locale={locale}
            mode="edit"
            series={access.data.series}
          />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>{t.orderSeriesConflict}</AlertDescription>
          </Alert>
        )
      ) : (
        <OrderReadError
          locale={locale}
          kind={access.kind}
          href={`${href}/edit`}
        />
      )}
    </DetailPage>
  );
}
