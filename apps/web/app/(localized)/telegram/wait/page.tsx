import { isLocale } from "@freight/i18n";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { TelegramWaitScreen } from "../../../../components/auth/telegram-browser-flow";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  return <TelegramWaitScreen locale={locale} />;
}
