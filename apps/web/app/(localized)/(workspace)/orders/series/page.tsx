import { isLocale, messages } from "@freight/i18n";
import { Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../components/cabinet/detail-page";
import { OrderReadError } from "../../../../../components/cabinet/order-display";
import {
  SeriesStatus,
  seriesDate,
  seriesFrequency,
} from "../../../../../components/cabinet/order-series-display";
import { readWorkspaceOrderSeries } from "../../../../../lib/order-access";
import { readFleetPageOffset } from "../../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const offset = readFleetPageOffset((await searchParams).offset);
  const access = await readWorkspaceOrderSeries(offset);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <DetailPage
      locale={locale}
      title={t.orderSeries}
      subtitle={t.orderSeriesHint}
      backHref="/orders"
      actions={
        access.kind === "allowed" ? (
          <Button asChild>
            <Link href="/orders/templates" prefetch={false}>
              {t.orderSeriesSelectTemplate}
            </Link>
          </Button>
        ) : undefined
      }
    >
      {access.kind === "allowed" ? (
        <>
          {access.data.items.length ? (
            <ul className="flex flex-col gap-2">
              {access.data.items.map((series) => (
                <li
                  key={series.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl bg-card p-4"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/orders/series/${series.id}`}
                      prefetch={false}
                      className="font-semibold underline-offset-4 [overflow-wrap:anywhere] hover:underline"
                    >
                      {series.name}
                    </Link>
                    <p className="text-muted-foreground text-sm">
                      {seriesFrequency(locale, series)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {t.orderSeriesNext}: {seriesDate(locale, series.nextDate)}
                    </p>
                  </div>
                  <SeriesStatus locale={locale} state={series.state} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{t.orderSeriesEmpty}</p>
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
                      href={`/orders/series?offset=${offset - 50}`}
                      prefetch={false}
                    >
                      {t.driverPrevious}
                    </Link>
                  </Button>
                )}
                {access.data.hasMore && offset < 10000 && (
                  <Button asChild variant="outline">
                    <Link
                      href={`/orders/series?offset=${offset + 50}`}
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
          kind={access.kind}
          href={`/orders/series?offset=${offset}`}
        />
      )}
    </DetailPage>
  );
}
