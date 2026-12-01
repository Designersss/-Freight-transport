import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button, PageLayout } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { EquipmentList } from "../../../../components/cabinet/equipment-list";
import {
  readFleetPageOffset,
  readWorkspaceEquipmentList,
} from "../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    archived?: string | string[];
    offset?: string | string[];
  }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const query = await searchParams;
  const archived = query.archived === "1";
  const offset = readFleetPageOffset(query.offset);
  const access = await readWorkspaceEquipmentList(offset, archived);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <PageLayout title={t.equipment}>
      {access.kind === "allowed" ? (
        <div className="flex min-w-0 flex-col gap-6">
          <div className="-mt-2 flex flex-wrap items-center justify-between gap-3">
            <p className="text-muted-foreground">{t.equipmentDescription}</p>
            {access.data.companyStatus === "ACTIVE" && (
              <Button asChild>
                <Link href="/equipment/new" prefetch={false}>
                  {t.equipmentCreate}
                </Link>
              </Button>
            )}
          </div>
          <EquipmentList
            locale={locale}
            page={access.data}
            offset={offset}
            archived={archived}
          />
        </div>
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "denied"
              ? t.companyDenied
              : access.kind === "limited"
                ? messages[locale].auth.limited
                : t.equipmentFailed}
          </AlertDescription>
        </Alert>
      )}
    </PageLayout>
  );
}
