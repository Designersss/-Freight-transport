import { isLocale, messages } from "@freight/i18n";
import { PageLayout, Skeleton, Spinner } from "@freight/ui";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { AuthPanel } from "./auth-panel";

type AuthTitle = keyof Pick<
  (typeof messages)["ru"]["auth"],
  | "accountTitle"
  | "cabinetTitle"
  | "emailChangeConfirmTitle"
  | "forgotTitle"
  | "loginTitle"
  | "registrationChecking"
  | "roleTitle"
  | "resetTitle"
  | "signupTitle"
  | "signupProfileTitle"
  | "telegramBotDraft"
  | "telegramBotReturn"
  | "telegramBotTitle"
  | "usernameTitle"
  | "verificationTitle"
>;

export async function RouteLoading({ title }: { title: AuthTitle }) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].auth;
  if (title === "cabinetTitle") {
    return (
      <PageLayout title={t[title]}>
        <div role="status" className="flex max-w-xl flex-col gap-4">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <span className="sr-only">{t.submitting}</span>
        </div>
      </PageLayout>
    );
  }
  return (
    <AuthPanel title={t[title]}>
      <div role="status" className="flex justify-center">
        <Spinner className="size-7 text-primary" />
        <span className="sr-only">{t[title]}</span>
      </div>
    </AuthPanel>
  );
}
