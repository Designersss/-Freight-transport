import type { orderListOutput, orderReadOutput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { z } from "zod";
import { DetailStatus } from "./detail-page";

export type OrderSummary = z.infer<typeof orderListOutput>["items"][number];
export type OrderDetail = z.infer<typeof orderReadOutput>["order"];

export function orderMoney(locale: Locale, amount: string | null) {
  if (amount === null) return messages[locale].workspace.orderNotSpecified;
  const [whole = "0", fraction = "00"] = amount.split(".");
  // The formatter receives an exact integer; the saved decimal fraction is
  // inserted without converting the amount to a floating-point Number.
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .formatToParts(BigInt(whole))
    .map((part) =>
      part.type === "fraction" ? fraction.padEnd(2, "0") : part.value,
    )
    .join("");
}

export function orderDate(locale: Locale, value: string, timeZone: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(value));
}

export function OrderStatus({
  locale,
  order,
}: {
  locale: Locale;
  order: Pick<OrderSummary, "status" | "source"> &
    Partial<Pick<OrderSummary, "archivedAt">>;
}) {
  const t = messages[locale].workspace;
  return (
    <DetailStatus
      label={
        order.archivedAt
          ? t.orderArchive
          : order.status === "DRAFT"
            ? t.orderDraft
            : order.source === "MARKETPLACE"
              ? t.requestSubmitted
              : t.orderSubmitted
      }
    />
  );
}

export function OrderReadError({
  locale,
  kind,
  href,
}: {
  locale: Locale;
  kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable";
  href: string;
}) {
  const t = messages[locale].workspace;
  return (
    <Alert variant="destructive">
      <AlertDescription>
        {kind === "denied"
          ? t.orderDenied
          : kind === "missing"
            ? t.orderMissing
            : kind === "limited"
              ? messages[locale].auth.limited
              : t.orderFailed}
        {(kind === "unavailable" || kind === "limited") && (
          <Button asChild variant="outline" className="mt-2">
            <Link href={href} prefetch={false}>
              {t.orderRetry}
            </Link>
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
