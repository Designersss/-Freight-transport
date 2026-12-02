import { isLocale } from "@freight/i18n";
import { notFound, redirect } from "next/navigation";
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
  if (query.telegram === "link-error")
    redirect("/account/telegram?telegram=link-error");
  return <Account locale={locale} />;
}
