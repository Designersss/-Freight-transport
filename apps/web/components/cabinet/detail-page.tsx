import { type Locale, messages } from "@freight/i18n";
import { Badge, Button, WorkspaceIcon } from "@freight/ui";
import { GuardedLink } from "@freight/ui/components/navigation-guard";
import { Link } from "@freight/ui/navigation";
import type { ReactNode } from "react";

export function DetailPage({
  locale,
  backHref,
  title,
  subtitle,
  emblem,
  status,
  actions,
  children,
}: {
  locale: Locale;
  backHref?: string;
  title: string;
  subtitle?: string;
  emblem?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main id="main-content" tabIndex={-1} className="movaro-main">
      <div className="flex min-w-0 flex-col gap-4">
        <div>
          {backHref ? (
            <Button
              asChild
              variant="ghost"
              className="px-0 text-muted-foreground"
            >
              <GuardedLink href={backHref} prefetch={false}>
                <WorkspaceIcon name="back" />
                {messages[locale].workspace.workspaceBack}
              </GuardedLink>
            </Button>
          ) : (
            <Button
              disabled
              variant="ghost"
              className="px-0 text-muted-foreground"
            >
              <WorkspaceIcon name="back" />
              {messages[locale].workspace.workspaceBack}
            </Button>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {emblem && (
            <span
              aria-hidden="true"
              className="movaro-workspace-avatar movaro-workspace-profile-avatar"
            >
              {emblem}
            </span>
          )}
          <div className="min-w-0 flex-[1_1_10rem]">
            <h1 className="font-semibold text-2xl tracking-tight [overflow-wrap:anywhere]">
              {title}
            </h1>
            {subtitle && (
              <p className="text-muted-foreground [overflow-wrap:anywhere]">
                {subtitle}
              </p>
            )}
          </div>
          {status}
        </div>
        {actions && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        )}
        {children}
      </div>
    </main>
  );
}

export function DetailStatus({
  label,
  active = false,
}: {
  label: string;
  active?: boolean;
}) {
  return (
    <Badge
      variant="secondary"
      className={
        active
          ? "max-w-full whitespace-normal bg-success/10 text-success"
          : "max-w-full whitespace-normal"
      }
    >
      {label}
    </Badge>
  );
}

export function DetailSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-3 rounded-xl bg-card p-4"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-base">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function DetailField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function DetailRelation({
  title,
  detail,
  emblem,
  href,
  status,
  action,
}: {
  title: string;
  detail: ReactNode;
  emblem: ReactNode;
  href?: string;
  status?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <li
      data-row-link={href ? "" : undefined}
      className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg px-2 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] sm:gap-y-0"
    >
      <span
        aria-hidden="true"
        className="col-start-1 row-start-1 flex size-9 items-center justify-center rounded-lg bg-muted font-medium text-muted-foreground"
      >
        {emblem}
      </span>
      <div className="col-start-2 row-start-1 min-w-0 [overflow-wrap:anywhere]">
        {href ? (
          <Link
            href={href}
            prefetch={false}
            data-row-link-target=""
            className="font-semibold"
          >
            {title}
          </Link>
        ) : (
          <p className="font-semibold">{title}</p>
        )}
        <div className="text-muted-foreground text-xs">{detail}</div>
      </div>
      {status && (
        <div className="col-start-2 row-start-2 min-w-0 sm:col-start-3 sm:row-start-1">
          {status}
        </div>
      )}
      {action && (
        <div
          data-row-actions=""
          className="col-start-3 row-start-1 sm:col-start-4"
        >
          {action}
        </div>
      )}
      {href && (
        <span className="hidden text-muted-foreground sm:col-start-5 sm:row-start-1 sm:block">
          <WorkspaceIcon name="chevronRight" />
        </span>
      )}
    </li>
  );
}
