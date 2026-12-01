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
import { EquipmentDetails } from "../../../../../components/cabinet/equipment-details";
import {
  readFleetPageOffset,
  readWorkspaceEquipment,
} from "../../../../../lib/workspace-access";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ equipmentId: string }>;
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { equipmentId } = await params;
  const offset = readFleetPageOffset((await searchParams).offset);
  const access = await readWorkspaceEquipment(equipmentId, offset);
  if (access.kind === "anonymous") redirect("/login");
  return (
    <PageLayout title={t.equipmentCard}>
      <div className="flex min-w-0 flex-col gap-6">
        <div>
          <Button asChild variant="ghost" className="px-0">
            <Link href="/equipment" prefetch={false}>
              <WorkspaceIcon name="back" />
              {t.workspaceBack}
            </Link>
          </Button>
        </div>
        {access.kind === "allowed" ? (
          <EquipmentDetails
            locale={locale}
            equipment={access.data.equipment}
            offset={offset}
          />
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
      </div>
    </PageLayout>
  );
}
