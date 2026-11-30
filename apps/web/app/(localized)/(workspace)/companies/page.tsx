import { isLocale, messages } from "@freight/i18n";
import {
  Alert,
  AlertDescription,
  Button,
  PageLayout,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { readWorkspaceDriverCompanies } from "../../../../lib/workspace-access";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string | string[] }>;
}) {
  const locale = await getLocale();
  if (!isLocale(locale)) notFound();
  const t = messages[locale].workspace;
  const query = await searchParams;
  const raw = typeof query.offset === "string" ? Number(query.offset) : 0;
  const offset =
    Number.isInteger(raw) && raw >= 0 && raw <= 10000 && raw % 50 === 0
      ? raw
      : 0;
  const access = await readWorkspaceDriverCompanies(offset);
  if (access.kind === "anonymous") redirect("/login");
  const formatter = new Intl.DateTimeFormat(
    locale === "ru" ? "ru-RU" : "en-GB",
    { dateStyle: "medium", timeZone: "UTC" },
  );
  return (
    <PageLayout title={t.companies}>
      {access.kind === "allowed" ? (
        <div className="flex min-w-0 flex-col gap-6">
          <p className="-mt-2 text-muted-foreground">{t.myCompaniesHint}</p>
          {access.data.items.length === 0 ? (
            <div className="movaro-workspace-empty">
              <p className="font-semibold">{t.myCompaniesEmpty}</p>
              <p className="text-muted-foreground">{t.myCompaniesJoinHint}</p>
            </div>
          ) : (
            <Table className="movaro-workspace-flat-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{t.company}</TableHead>
                  <TableHead>{t.driverJoined}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {access.data.items.map(({ company, joinedAt }) => (
                  <TableRow key={company.id}>
                    <TableCell>
                      <Link
                        href={`/companies/${company.id}`}
                        prefetch={false}
                        className="font-semibold hover:underline"
                      >
                        {company.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {formatter.format(new Date(joinedAt))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {(offset > 0 || access.data.hasMore) && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-muted-foreground text-xs">
                {t.driverPage} {offset / 50 + 1}
              </p>
              <div className="flex gap-2">
                {offset > 0 && (
                  <Button asChild variant="outline">
                    <Link
                      href={`/companies?offset=${offset - 50}`}
                      prefetch={false}
                    >
                      {t.driverPrevious}
                    </Link>
                  </Button>
                )}
                {access.data.hasMore && offset < 10000 && (
                  <Button asChild variant="outline">
                    <Link
                      href={`/companies?offset=${offset + 50}`}
                      prefetch={false}
                    >
                      {t.driverNext}
                    </Link>
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <Alert variant="destructive">
          <AlertDescription>
            {access.kind === "denied"
              ? t.myCompaniesDenied
              : access.kind === "limited"
                ? messages[locale].auth.limited
                : t.myCompaniesFailed}
          </AlertDescription>
        </Alert>
      )}
    </PageLayout>
  );
}
