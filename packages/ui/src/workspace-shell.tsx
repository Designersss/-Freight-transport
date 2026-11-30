"use client";

import { type Locale, messages } from "@freight/i18n";
import {
  Building2,
  ChevronDown,
  House,
  Lock,
  Menu,
  PanelLeft,
  Settings,
  UserRound,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "./components/button";
import { Popover, PopoverContent, PopoverTrigger } from "./components/popover";
import {
  WorkspaceIcon,
  type WorkspaceIconName,
} from "./components/workspace-icon";
import { Header } from "./header";
import { Link, usePathname } from "./navigation";
import type { Theme } from "./theme";
import { workspaceSidebarCookie } from "./workspace-preferences";

export interface WorkspaceSection {
  label: string;
  icon: WorkspaceIconName;
  href?: string;
}

interface WorkspaceShellProps {
  locale: Locale;
  initialTheme: Theme;
  initialCollapsed: boolean;
  workspaceName: string;
  userName: string;
  initials: string;
  roleLabel: string;
  sections: readonly WorkspaceSection[];
  children: ReactNode;
  navigation?: { overviewHref: string; settingsHref?: string };
  avatar?: ReactNode;
  accountAction?: ReactNode;
  saveLocale?: (locale: Locale) => Promise<boolean>;
  sessionEnded?: boolean;
}

export function WorkspaceShell({
  locale,
  initialTheme,
  initialCollapsed,
  workspaceName,
  userName,
  initials,
  roleLabel,
  sections,
  children,
  navigation = { overviewHref: "/dashboard", settingsHref: "/account" },
  avatar,
  accountAction,
  saveLocale,
  sessionEnded = false,
}: WorkspaceShellProps) {
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [accountOpen, setAccountOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [hintsDismissed, setHintsDismissed] = useState(false);
  const pathname = usePathname();
  const { overviewHref, settingsHref } = navigation;
  const onOverview = pathname === overviewHref;
  const onAccount = pathname === settingsHref;
  const currentSection = sections.find((section) => section.href === pathname);

  useEffect(() => {
    if (!collapsed) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key === "Escape") setHintsDismissed(true);
    }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [collapsed]);

  function toggleSidebar() {
    const next = !collapsed;
    setCollapsed(next);
    setHintsDismissed(false);
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    // biome-ignore lint/suspicious/noDocumentCookie: one non-sensitive preference, compatible with browsers without Cookie Store API.
    document.cookie = `${workspaceSidebarCookie}=${next ? "collapsed" : "expanded"}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  }

  const accountMenu = (
    <Popover open={accountOpen} onOpenChange={setAccountOpen}>
      <PopoverTrigger asChild>
        <Button
          aria-label={t.accountMenu}
          className="movaro-workspace-user"
          variant="ghost"
          size="sm"
        >
          <span className="movaro-workspace-avatar">{avatar ?? initials}</span>
          <span className="movaro-workspace-user-details" aria-hidden="true">
            <span className="truncate font-semibold">{userName}</span>
            <span className="truncate text-muted-foreground text-xs">
              {roleLabel}
            </span>
          </span>
          <ChevronDown aria-hidden="true" size={14} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="movaro-workspace-popover w-72"
        aria-label={t.accountMenu}
      >
        <div className="mb-2 min-w-0 border-border border-b pb-3">
          <p className="break-words font-semibold">{userName}</p>
          <p className="text-muted-foreground text-xs">{roleLabel}</p>
        </div>
        {settingsHref && (
          <Button asChild variant="ghost" className="w-full justify-start">
            <Link
              href={settingsHref}
              prefetch={false}
              onClick={() => setAccountOpen(false)}
            >
              <Settings aria-hidden="true" />
              {auth.cabinetSettings}
            </Link>
          </Button>
        )}
        {accountAction}
      </PopoverContent>
    </Popover>
  );

  function sectionLinks() {
    return sections.map((section) =>
      section.href ? (
        <Link
          key={section.label}
          href={section.href}
          prefetch={false}
          aria-current={pathname === section.href ? "page" : undefined}
          aria-label={section.label}
          className="movaro-workspace-nav-item"
          onClick={() => setMoreOpen(false)}
        >
          <WorkspaceIcon name={section.icon} />
          <span className="movaro-workspace-nav-label">{section.label}</span>
          <span aria-hidden="true" className="movaro-workspace-hint">
            {section.label}
          </span>
        </Link>
      ) : (
        <div
          key={section.label}
          className="movaro-workspace-nav-item movaro-workspace-planned"
        >
          <WorkspaceIcon name={section.icon} />
          <span className="movaro-workspace-nav-label">{section.label}</span>
          <span aria-hidden="true" className="movaro-workspace-hint">
            {section.label} — {t.planned}
          </span>
          <Lock aria-hidden="true" size={12} />
          <span className="sr-only"> — {t.planned}</span>
        </div>
      ),
    );
  }

  return (
    <div
      className={sessionEnded ? undefined : "movaro-workspace-shell"}
      data-collapsed={collapsed}
    >
      {!sessionEnded && (
        <>
          <Header
            locale={locale}
            initialTheme={initialTheme}
            centeredBrand
            leading={
              <>
                <Button
                  aria-controls="workspace-sidebar"
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? t.expand : t.collapse}
                  size="icon"
                  variant="ghost"
                  onClick={toggleSidebar}
                >
                  <PanelLeft aria-hidden="true" />
                </Button>
                <span className="movaro-workspace-breadcrumb">
                  {workspaceName} /{" "}
                  {onAccount
                    ? t.settings
                    : (currentSection?.label ?? t.overview)}
                </span>
              </>
            }
            trailing={accountMenu}
            {...(saveLocale ? { saveLocale } : {})}
          />
          <aside
            className="movaro-workspace-sidebar"
            data-hints-dismissed={hintsDismissed}
            id="workspace-sidebar"
          >
            <div className="movaro-workspace-identity">
              <span className="movaro-workspace-avatar">
                {workspaceName === roleLabel ? (
                  <UserRound aria-hidden="true" size={16} />
                ) : (
                  <Building2 aria-hidden="true" size={16} />
                )}
              </span>
              <div className="movaro-workspace-nav-label min-w-0">
                <p className="truncate font-semibold">{workspaceName}</p>
                <p className="truncate text-muted-foreground text-xs">
                  {roleLabel}
                </p>
              </div>
            </div>
            <nav
              aria-label={messages[locale].common.navigation}
              onPointerOver={() => setHintsDismissed(false)}
              onFocus={() => setHintsDismissed(false)}
            >
              <Link
                aria-current={onOverview ? "page" : undefined}
                aria-label={t.overview}
                className="movaro-workspace-nav-item"
                href={overviewHref}
              >
                <House aria-hidden="true" size={16} />
                <span className="movaro-workspace-nav-label">{t.overview}</span>
                <span aria-hidden="true" className="movaro-workspace-hint">
                  {t.overview}
                </span>
              </Link>
              <p className="movaro-workspace-nav-heading">
                {sections.some((section) => section.href)
                  ? t.sections
                  : t.upcoming}
              </p>
              {sectionLinks()}
              {settingsHref && (
                <Link
                  aria-current={onAccount ? "page" : undefined}
                  aria-label={t.settings}
                  className="movaro-workspace-nav-item movaro-workspace-settings"
                  href={settingsHref}
                  prefetch={false}
                >
                  <Settings aria-hidden="true" size={16} />
                  <span className="movaro-workspace-nav-label">
                    {t.settings}
                  </span>
                  <span aria-hidden="true" className="movaro-workspace-hint">
                    {t.settings}
                  </span>
                </Link>
              )}
            </nav>
          </aside>
        </>
      )}
      <div className="movaro-workspace-content">{children}</div>
      {!sessionEnded && (
        <nav
          className="movaro-workspace-mobile"
          data-settings={Boolean(settingsHref)}
          aria-label={t.mobileNavigation}
        >
          <Link
            aria-current={onOverview ? "page" : undefined}
            href={overviewHref}
          >
            <House aria-hidden="true" size={18} />
            {t.overview}
          </Link>
          {settingsHref && (
            <Link
              aria-current={onAccount ? "page" : undefined}
              href={settingsHref}
              prefetch={false}
            >
              <Settings aria-hidden="true" size={18} />
              {t.settings}
            </Link>
          )}
          <Popover open={moreOpen} onOpenChange={setMoreOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost">
                <Menu aria-hidden="true" size={18} />
                {t.more}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              side="top"
              className="movaro-workspace-popover w-64"
              aria-label={
                sections.some((section) => section.href)
                  ? t.sections
                  : t.upcoming
              }
            >
              <p className="mb-2 text-muted-foreground text-xs">
                {sections.some((section) => section.href)
                  ? t.sections
                  : t.upcoming}
              </p>
              {sectionLinks()}
            </PopoverContent>
          </Popover>
        </nav>
      )}
    </div>
  );
}
