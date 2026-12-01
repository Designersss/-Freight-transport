import { isLocale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  PageLayout,
  WorkspaceIcon,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { EquipmentForm } from "../../../../../components/cabinet/equipment-form";
import { readWorkspaceCompany } from "../../../../../lib/workspace-access";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const access = await readWorkspaceCompany();
  if (access.kind === "anonymous") redirect("/login");
  return (
    <PageLayout title={t.equipmentCreate}>
      <div className="flex min-w-0 flex-col gap-6">
        <div>
          <Button asChild variant="ghost" className="px-0">
            <Link href="/equipment" prefetch={false}>
              <WorkspaceIcon name="back" />
              {t.workspaceBack}
            </Link>
          </Button>
        </div>
        {access.kind === "allowed" && access.company.status === "ACTIVE" ? (
          <EquipmentForm locale={locale} />
        ) : (
          <Alert variant="destructive">
            <AlertDescription>
              {access.kind === "allowed"
                ? t.companyBlockedHint
                : access.kind === "denied"
                  ? t.companyDenied
                  : access.kind === "limited"
                    ? messages[locale].auth.limited
                    : t.equipmentFailed}
            </AlertDescription>
          </Alert>
        )}
      </div>
    </PageLayout>
  );
}
