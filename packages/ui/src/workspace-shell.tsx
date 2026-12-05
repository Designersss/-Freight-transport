"use client";

import { type Locale, messages } from "@freight/i18n";
import {
  ChevronDown,
  House,
  Lock,
  Menu,
  PanelLeft,
  Settings,
  UserRound,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Button } from "./components/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./components/dialog";
import { GuardedLink as Link } from "./components/navigation-guard";
import { Popover, PopoverContent, PopoverTrigger } from "./components/popover";
import {
  WorkspaceIcon,
  type WorkspaceIconName,
} from "./components/workspace-icon";
import { Header } from "./header";
import { usePathname } from "./navigation";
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
  mobileApp?: boolean;
}

export function WorkspaceShell({
  locale,
  initialTheme,
  initialCollapsed,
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
  mobileApp = false,
}: WorkspaceShellProps) {
  const sidebarId = useId();
  const t = messages[locale].workspace;
  const auth = messages[locale].auth;
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [hintsDismissed, setHintsDismissed] = useState(false);
  const pathname = usePathname();
  const { overviewHref, settingsHref } = navigation;
  const onOverview = pathname === overviewHref;
  const onAccount = Boolean(
    settingsHref &&
      (pathname === settingsHref || pathname.startsWith(`${settingsHref}/`)),
  );

  const mobileSections = sections.filter((section) => section.href).slice(0, 3);
  const mobileIndex = onOverview
    ? 0
    : mobileSections.findIndex(
        (section) =>
          section.href &&
          (pathname === section.href ||
            pathname.startsWith(`${section.href}/`)),
      ) + 1;
  const tabCount = mobileSections.length + 2;
  const activeTab = mobileIndex > 0 || onOverview ? mobileIndex : tabCount - 1;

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

  function accountMenu(mobile = false) {
    const open = mobile ? mobileAccountOpen : accountOpen;
    const setOpen = mobile ? setMobileAccountOpen : setAccountOpen;

    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          {mobile ? (
            <Button
              aria-label={`${t.profile} — ${t.accountMenu}`}
              variant="ghost"
              size="default"
            >
              <UserRound aria-hidden="true" size={18} />
              {t.profile}
            </Button>
          ) : (
            <Button
              aria-label={`${initials} ${userName} ${roleLabel} — ${t.accountMenu}`}
              className="movaro-workspace-user"
              variant="ghost"
              size="sm"
            >
              <span className="movaro-workspace-avatar" aria-hidden="true">
                {avatar ?? initials}
              </span>
              <span
                className="movaro-workspace-user-details"
                aria-hidden="true"
              >
                <span className="truncate font-semibold">{userName}</span>
                <span className="truncate text-muted-foreground text-xs">
                  {roleLabel}
                </span>
              </span>
              <ChevronDown aria-hidden="true" size={14} />
            </Button>
          )}
        </PopoverTrigger>
        <PopoverContent
          align="end"
          side={mobile ? "top" : "right"}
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
                onClick={() => setOpen(false)}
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
  }

  function sectionLinks(items = sections) {
    return items.map((section) =>
      section.href ? (
        <Link
          key={section.label}
          href={section.href}
          prefetch={false}
          aria-current={
            pathname === section.href
              ? "page"
              : pathname.startsWith(`${section.href}/`)
                ? "location"
                : undefined
          }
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
      data-mobile-app={mobileApp}
    >
      {!sessionEnded && (
        <>
          {!mobileApp && (
            <Header
              locale={locale}
              initialTheme={initialTheme}
              centeredBrand
              {...(saveLocale ? { saveLocale } : {})}
            />
          )}
          <aside
            className="movaro-workspace-sidebar"
            data-hints-dismissed={hintsDismissed}
            id={sidebarId}
          >
            <Button
              aria-controls={sidebarId}
              aria-expanded={!collapsed}
              aria-label={collapsed ? t.expand : t.collapse}
              className="movaro-workspace-toggle"
              size="icon-sm"
              variant="ghost"
              onClick={toggleSidebar}
            >
              <PanelLeft aria-hidden="true" />
            </Button>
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
                prefetch={false}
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
            <div className="movaro-workspace-account">{accountMenu()}</div>
          </aside>
        </>
      )}
      <div className="movaro-workspace-content">{children}</div>
      {!sessionEnded && mobileApp && (
        <div className="orvano-mobile-dock-guard">
          <nav
            className="movaro-workspace-mobile orvano-mobile-dock"
            aria-label={t.mobileNavigation}
            style={{
              gridTemplateColumns: `repeat(${tabCount}, minmax(0, 1fr))`,
            }}
          >
            <span aria-hidden="true" className="orvano-mobile-track">
              <span
                className="orvano-mobile-indicator"
                style={{
                  width: `${100 / tabCount}%`,
                  left: `${(activeTab * 100) / tabCount}%`,
                }}
              />
            </span>
            <Link
              aria-current={onOverview ? "page" : undefined}
              href={overviewHref}
              prefetch={false}
            >
              <House aria-hidden="true" size={20} />
              {t.overview}
            </Link>
            {mobileSections.map(
              (section) =>
                section.href && (
                  <Link
                    key={section.href}
                    href={section.href}
                    aria-current={
                      pathname === section.href
                        ? "page"
                        : pathname.startsWith(`${section.href}/`)
                          ? "location"
                          : undefined
                    }
                    prefetch={false}
                  >
                    <WorkspaceIcon name={section.icon} />
                    {section.icon === "equipment"
                      ? t.mobileEquipment
                      : section.icon === "company"
                        ? t.mobileCompanies
                        : section.label}
                  </Link>
                ),
            )}
            <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
              <DialogTrigger asChild>
                <Button
                  variant="ghost"
                  data-active={activeTab === tabCount - 1}
                >
                  <WorkspaceIcon name="more" />
                  {t.more}
                </Button>
              </DialogTrigger>
              <DialogContent
                closeLabel={messages[locale].common.close}
                className="orvano-mobile-sheet"
                aria-describedby={undefined}
              >
                <DialogTitle className="mb-3">
                  {sections.some((section) => section.href)
                    ? t.sections
                    : t.upcoming}
                </DialogTitle>
                <div className="mb-2 flex min-w-0 items-center gap-3 border-border border-b pb-3">
                  <span className="movaro-workspace-avatar">
                    {avatar ?? initials}
                  </span>
                  <div className="min-w-0">
                    <p className="break-words font-semibold">{userName}</p>
                    <p className="text-muted-foreground text-xs">{roleLabel}</p>
                  </div>
                </div>
                {settingsHref && (
                  <Link
                    href={settingsHref}
                    prefetch={false}
                    aria-current={onAccount ? "page" : undefined}
                    className="movaro-workspace-nav-item"
                    onClick={() => setMoreOpen(false)}
                  >
                    <Settings aria-hidden="true" size={18} />
                    {t.settings}
                  </Link>
                )}
                {sectionLinks(
                  sections.filter(
                    (section) => !mobileSections.includes(section),
                  ),
                )}
                {accountAction}
              </DialogContent>
            </Dialog>
          </nav>
        </div>
      )}
      {!sessionEnded && !mobileApp && (
        <nav
          className="movaro-workspace-mobile"
          data-settings={Boolean(settingsHref)}
          aria-label={t.mobileNavigation}
        >
          <Link
            aria-current={onOverview ? "page" : undefined}
            href={overviewHref}
            prefetch={false}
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
          {accountMenu(true)}
        </nav>
      )}
    </div>
  );
}
