import { isLocale, messages } from "@freight/i18n";
import { Button, PageLayout } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { PwaInstallSettings } from "../../components/pwa-runtime";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();

  return (
    <PageLayout title={messages[locale].web.title}>
      <p className="movaro-description">{messages[locale].web.description}</p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/login" locale={locale}>
            {messages[locale].auth.login}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/signup" locale={locale}>
            {messages[locale].auth.signup}
          </Link>
        </Button>
      </div>
      <div className="mt-6 max-w-md">
        <PwaInstallSettings locale={locale} />
      </div>
      <Link
        href="/licenses"
        locale={locale}
        className="mt-6 inline-block text-muted-foreground text-xs underline underline-offset-2"
      >
        {messages[locale].web.dataLicenses}
      </Link>
    </PageLayout>
  );
}
