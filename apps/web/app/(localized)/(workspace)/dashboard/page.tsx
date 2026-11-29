import { isLocale } from "@freight/i18n";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import {
  CabinetFailure,
  CabinetView,
} from "../../../../components/cabinet/cabinet-view";
import { readWorkspaceAccess } from "../../../../lib/workspace-access";

export default async function Page() {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const access = await readWorkspaceAccess();
  if (access.kind === "anonymous") redirect("/login");
  if (access.kind === "allowed")
    return <CabinetView locale={locale} profile={access.profile} />;
  return <CabinetFailure locale={locale} denied={access.kind === "denied"} />;
}
