import { isLocale } from "@freight/i18n";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { TelegramRegistration } from "../../../../components/auth/telegram-registration";
import { redirectAuthenticatedGuest } from "../../../../lib/cabinet-access";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  await redirectAuthenticatedGuest();
  return <TelegramRegistration locale={locale} />;
}
