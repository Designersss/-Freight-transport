import type { DocumentSubject } from "@freight/auth/contracts";
import { isLocale, messages } from "@freight/i18n";
import { Alert, AlertDescription, Button } from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { z } from "zod";
import {
  DetailPage,
  DetailSection,
} from "../../../../../../components/cabinet/detail-page";
import { DocumentList } from "../../../../../../components/cabinet/document-list";
import {
  readFleetPageOffset,
  readWorkspaceAccess,
  readWorkspaceCompany,
  readWorkspaceDocuments,
  readWorkspaceDriver,
  readWorkspaceDriverCompany,
  readWorkspaceEquipment,
  readWorkspaceMaintenanceWork,
} from "../../../../../../lib/workspace-access";

type Context = {
  subject: DocumentSubject;
  companyId: string;
  subtitle: string;
  backHref: string;
  canWrite: boolean;
};

type Failure = {
  kind: "anonymous" | "denied" | "missing" | "limited" | "unavailable";
};

type Scope = Failure | { kind: "allowed"; context: Context };

async function resolveContext(
  kind: string,
  resourceId: string,
  query: { companyId?: string | string[]; equipmentId?: string | string[] },
): Promise<Scope> {
  const session = await readWorkspaceAccess();
  if (session.kind !== "allowed") return { kind: session.kind };
  if (session.profile.role === "DRIVER") {
    const companyId = z.uuid().safeParse(query.companyId);
    if (!companyId.success || kind === "maintenance") return { kind: "denied" };
    const membership = await readWorkspaceDriverCompany(companyId.data);
    if (membership.kind !== "allowed") return { kind: membership.kind };
    const driver = membership.data.driver;
    if (
      driver.endedAt ||
      driver.driver.status !== "ACTIVE" ||
      driver.company.status !== "ACTIVE"
    ) {
      return { kind: "denied" };
    }
    const backHref = `/companies/${driver.company.id}`;
    if (kind === "driver" && resourceId === driver.driverUserId) {
      return {
        kind: "allowed",
        context: {
          subject: { kind: "driver", driverUserId: driver.driverUserId },
          companyId: driver.company.id,
          subtitle: driver.company.name,
          backHref,
          canWrite: false,
        },
      };
    }
    if (kind === "equipment") {
      const equipment = driver.equipment.find(
        (item) => item.id === resourceId && item.status !== "ARCHIVED",
      );
      if (equipment) {
        return {
          kind: "allowed",
          context: {
            subject: { kind: "equipment", equipmentId: equipment.id },
            companyId: driver.company.id,
            subtitle: `${equipment.brand} ${equipment.model}`,
            backHref,
            canWrite: false,
          },
        };
      }
    }
    return { kind: "missing" };
  }
  if (session.profile.role !== "COMPANY_OWNER") return { kind: "denied" };
  if (kind === "driver") {
    const access = await readWorkspaceDriver(resourceId);
    if (access.kind !== "allowed") return { kind: access.kind };
    const driver = access.driver;
    if (driver.company.status !== "ACTIVE") return { kind: "denied" };
    return {
      kind: "allowed",
      context: {
        subject: { kind: "driver", driverUserId: driver.driverUserId },
        companyId: driver.company.id,
        subtitle: `${driver.driver.firstName} ${driver.driver.lastName}`,
        backHref: `/drivers/${encodeURIComponent(driver.driverUserId)}`,
        canWrite: !driver.endedAt && driver.driver.status === "ACTIVE",
      },
    };
  }
  if (kind !== "equipment" && kind !== "maintenance")
    return { kind: "missing" };
  const id = z
    .uuid()
    .safeParse(kind === "maintenance" ? query.equipmentId : resourceId);
  if (!id.success) return { kind: "missing" };
  const company = await readWorkspaceCompany();
  if (company.kind !== "allowed") return { kind: company.kind };
  if (company.company.status !== "ACTIVE") return { kind: "denied" };
  const access = await readWorkspaceEquipment(id.data);
  if (access.kind !== "allowed") return { kind: access.kind };
  const equipment = access.data.equipment;
  const backHref = `/equipment/${equipment.id}`;
  if (kind === "maintenance") {
    if (!z.uuid().safeParse(resourceId).success) return { kind: "missing" };
    const work = await readWorkspaceMaintenanceWork(equipment.id, resourceId);
    if (work.kind !== "allowed") return { kind: work.kind };
    return {
      kind: "allowed",
      context: {
        subject: {
          kind: "maintenance",
          equipmentId: equipment.id,
          maintenanceId: work.data.work.id,
        },
        companyId: company.company.id,
        subtitle: work.data.work.title,
        backHref: `${backHref}/maintenance/${work.data.work.id}`,
        canWrite: equipment.status !== "ARCHIVED",
      },
    };
  }
  return {
    kind: "allowed",
    context: {
      subject: { kind: "equipment", equipmentId: equipment.id },
      companyId: company.company.id,
      subtitle: `${equipment.brand} ${equipment.model}`,
      backHref,
      canWrite: equipment.status !== "ARCHIVED",
    },
  };
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string; resourceId: string }>;
  searchParams: Promise<{
    companyId?: string | string[];
    equipmentId?: string | string[];
    offset?: string | string[];
  }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const { kind, resourceId } = await params;
  if (!["equipment", "driver", "maintenance"].includes(kind)) notFound();
  const query = await searchParams;
  const offset = readFleetPageOffset(query.offset);
  const scope = await resolveContext(kind, resourceId, query);
  if (scope.kind === "anonymous") redirect("/login");
  const access =
    scope.kind === "allowed"
      ? await readWorkspaceDocuments(
          scope.context.companyId,
          scope.context.subject,
          offset,
        )
      : scope;
  if (access.kind === "anonymous") redirect("/login");
  const context = scope.kind === "allowed" ? scope.context : null;
  const title =
    kind === "maintenance" ? t.documentsAttachments : t.documentsTitle;
  const pageHref = (next: number) => {
    const search = new URLSearchParams({ offset: String(next) });
    if (typeof query.companyId === "string")
      search.set("companyId", query.companyId);
    if (typeof query.equipmentId === "string")
      search.set("equipmentId", query.equipmentId);
    return `/documents/${kind}/${encodeURIComponent(resourceId)}?${search}`;
  };
  return (
    <DetailPage
      locale={locale}
      backHref={context?.backHref ?? "/dashboard"}
      title={title}
      {...(context ? { subtitle: context.subtitle } : {})}
    >
      {context && access.kind === "allowed" ? (
        <>
          <DocumentList
            key={`${context.companyId}:${kind}:${resourceId}:${offset}`}
            locale={locale}
            subject={context.subject}
            canWrite={context.canWrite}
            items={access.data.items}
          />
          {(offset > 0 || access.data.hasMore) && (
            <div className="flex flex-wrap gap-2">
              {offset > 0 && (
                <Button asChild variant="outline">
                  <Link href={pageHref(offset - 50)} prefetch={false}>
                    {t.driverPrevious}
                  </Link>
                </Button>
              )}
              {access.data.hasMore && offset < 10000 && (
                <Button asChild variant="outline">
                  <Link href={pageHref(offset + 50)} prefetch={false}>
                    {t.driverNext}
                  </Link>
                </Button>
              )}
            </div>
          )}
        </>
      ) : (
        <DetailSection title={title}>
          <Alert variant="destructive">
            <AlertDescription>
              {access.kind === "denied" || access.kind === "missing"
                ? t.companyDenied
                : access.kind === "limited"
                  ? messages[locale].auth.limited
                  : t.documentsLoadFailed}
            </AlertDescription>
          </Alert>
        </DetailSection>
      )}
    </DetailPage>
  );
}
