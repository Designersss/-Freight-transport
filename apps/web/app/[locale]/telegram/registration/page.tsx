import { isLocale } from "@freight/i18n";
import { notFound } from "next/navigation";
import { TelegramRegistration } from "../../../../components/auth/telegram-registration";
import { redirectAuthenticatedGuest } from "../../../../lib/cabinet-access";

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await redirectAuthenticatedGuest(locale);
  return <TelegramRegistration locale={locale} />;
}
