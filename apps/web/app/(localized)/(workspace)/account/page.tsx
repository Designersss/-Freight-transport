import { isLocale } from "@freight/i18n";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { Account } from "../../../../components/auth/account";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  return (
    <Account
      locale={locale}
      telegramLinkError={query.telegram === "link-error"}
    />
  );
}
