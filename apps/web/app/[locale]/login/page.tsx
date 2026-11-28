import { isLocale } from "@freight/i18n";
import { notFound } from "next/navigation";
import { AuthForm } from "../../../components/auth/auth-form";
import { redirectAuthenticatedGuest } from "../../../lib/cabinet-access";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await redirectAuthenticatedGuest(locale);
  const query = await searchParams;
  return (
    <AuthForm
      mode="login"
      locale={locale}
      invalid={Boolean(query.error)}
      completed={
        query.reset === "done"
          ? "reset"
          : query.verified === "done"
            ? "registration"
            : false
      }
      telegramError={query.telegram === "error"}
    />
  );
}
