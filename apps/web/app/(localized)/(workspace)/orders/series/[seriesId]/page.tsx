import { isLocale, messages } from "@freight/i18n";
import { Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  DetailField,
  DetailPage,
  DetailSection,
  DetailStatus,
} from "../../../../../../components/cabinet/detail-page";
import { OrderReadError } from "../../../../../../components/cabinet/order-display";
import { OrderSeriesActions } from "../../../../../../components/cabinet/order-series-actions";
import {
  SeriesStatus,
  seriesDate,
  seriesFrequency,
} from "../../../../../../components/cabinet/order-series-display";
import { readWorkspaceOrderOccurrences } from "../../../../../../lib/order-access";
import { readFleetPageOffset } from "../../../../../../lib/workspace-access";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ seriesId: string }>;
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { seriesId } = await params;
  const offset = readFleetPageOffset((await searchParams).offset);
  const href = `/orders/series/${encodeURIComponent(seriesId)}`;
  const access = await readWorkspaceOrderOccurrences(seriesId, offset);
  if (access.kind === "anonymous") redirect("/login");
  if (access.kind !== "allowed")
    return (
      <DetailPage
        locale={locale}
        title={t.orderSeries}
        backHref="/orders/series"
      >
        <OrderReadError
          locale={locale}
          kind={access.kind}
          href={`${href}?offset=${offset}`}
        />
      </DetailPage>
    );
  const { series, items, hasMore } = access.data;
  const labels = {
    CREATED: t.orderSeriesCreated,
    MISSED: t.orderSeriesMissed,
    ATTENTION: t.orderSeriesAttention,
  };
  const reasons = {
    START_PASSED: t.orderSeriesStartPassed,
    INVALID_PERIOD: t.orderSeriesInvalidPeriod,
    AMBIGUOUS: t.orderSeriesAmbiguous,
    NONEXISTENT: t.orderSeriesNonexistent,
  };
  return (
    <DetailPage
      locale={locale}
      title={series.name}
      subtitle={t.orderSeries}
      backHref="/orders/series"
      status={<SeriesStatus locale={locale} state={series.state} />}
      actions={
        <OrderSeriesActions
          key={`${series.id}:${series.revision}:${series.state}`}
          locale={locale}
          series={series}
        />
      }
    >
      <DetailSection title={t.detailInformation}>
        <dl className="grid gap-3 sm:grid-cols-2">
          <DetailField label={t.orderSeriesFrequency}>
            {seriesFrequency(locale, series)}
          </DetailField>
          <DetailField label={t.orderSeriesZone}>{series.timeZone}</DetailField>
          <DetailField label={t.orderSeriesStart}>
            {seriesDate(locale, series.startDate)}
          </DetailField>
          <DetailField label={t.orderSeriesEnd}>
            {seriesDate(locale, series.endDate)}
          </DetailField>
          <DetailField label={t.orderSeriesLead}>{series.leadDays}</DetailField>
          <DetailField label={t.orderSeriesNext}>
            {seriesDate(locale, series.nextDate)}
          </DetailField>
        </dl>
        <p className="text-muted-foreground text-sm">{t.orderSeriesHint}</p>
      </DetailSection>
      <DetailSection title={t.orderSeriesOccurrences}>
        {items.length ? (
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
              >
                <div>
                  <p className="font-medium">
                    {seriesDate(locale, item.occurrenceDate)}
                  </p>
                  {item.reason && (
                    <p className="text-muted-foreground text-sm">
                      {reasons[item.reason]}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <DetailStatus
                    label={labels[item.state]}
                    active={item.state === "CREATED"}
                  />
                  {item.orderId && (
                    <Button asChild variant="outline">
                      <Link href={`/orders/${item.orderId}`} prefetch={false}>
                        {t.orderTemplateOpen}
                      </Link>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">
            {t.orderSeriesOccurrencesEmpty}
          </p>
        )}
        {(offset > 0 || hasMore) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-muted-foreground text-xs">
              {t.driverPage} {offset / 50 + 1}
            </p>
            <div className="flex gap-2">
              {offset > 0 && (
                <Button asChild variant="outline">
                  <Link href={`${href}?offset=${offset - 50}`} prefetch={false}>
                    {t.driverPrevious}
                  </Link>
                </Button>
              )}
              {hasMore && offset < 10000 && (
                <Button asChild variant="outline">
                  <Link href={`${href}?offset=${offset + 50}`} prefetch={false}>
                    {t.driverNext}
                  </Link>
                </Button>
              )}
            </div>
            {hasMore && offset >= 10000 && <p>{t.orderLimit}</p>}
          </div>
        )}
      </DetailSection>
    </DetailPage>
  );
}
