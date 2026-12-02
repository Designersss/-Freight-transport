import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription } from "@freight/ui";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { DetailPage } from "../../../../../components/cabinet/detail-page";
import { EquipmentDetails } from "../../../../../components/cabinet/equipment-details";
import {
  readFleetPageOffset,
  readWorkspaceAccess,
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
  const session = await readWorkspaceAccess();
  const access = await readWorkspaceEquipment(equipmentId, offset);
  if (access.kind === "anonymous") redirect("/login");
  if (access.kind === "allowed" && session.kind === "allowed") {
    return (
      <EquipmentDetails
        locale={locale}
        equipment={access.data.equipment}
        offset={offset}
        timeZone={session.profile.timeZone}
      />
    );
  }
  return (
    <DetailPage locale={locale} backHref="/equipment" title={t.equipmentCard}>
      <Alert variant="destructive">
        <AlertDescription>
          {access.kind === "denied"
            ? t.companyDenied
            : access.kind === "limited"
              ? messages[locale].auth.limited
              : t.equipmentFailed}
        </AlertDescription>
      </Alert>
    </DetailPage>
  );
}
