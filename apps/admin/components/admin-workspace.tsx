"use client";

import { profileLocaleInput } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import { type Theme, WorkspaceShell } from "@freight/ui";
import { type ReactNode, useState } from "react";
import { AdminLogout } from "./admin-logout";

async function saveLocale(language: Locale) {
  const response = await fetch("/api/auth/profile/locale", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ locale: language }),
  });
  if (!response.ok) return false;
  const value = profileLocaleInput.safeParse(await response.json());
  return value.success && value.data.locale === language;
}

export function AdminWorkspace({
  locale,
  initialTheme,
  initialCollapsed,
  name,
  children,
}: {
  locale: Locale;
  initialTheme: Theme;
  initialCollapsed: boolean;
  name: string;
  children: ReactNode;
}) {
  const t = messages[locale];
  const [ended, setEnded] = useState(false);
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .toLocaleUpperCase(locale);

  if (ended) return null;
  return (
    <WorkspaceShell
      locale={locale}
      initialTheme={initialTheme}
      initialCollapsed={initialCollapsed}
      workspaceName={t.admin.title}
      userName={name}
      initials={initials}
      roleLabel={t.admin.role}
      navigation={{ overviewHref: "/" }}
      sections={[
        { label: t.admin.moderation, icon: "inbox" },
        { label: t.admin.allRequests, icon: "requests" },
        { label: t.admin.companies, icon: "company" },
        { label: t.admin.users, icon: "users" },
        {
          label: t.admin.equipment.title,
          icon: "equipment",
          href: "/directories/equipment",
        },
        { label: t.admin.subscriptions, icon: "wallet" },
        { label: t.workspace.analytics, icon: "chart" },
        { label: t.admin.platformSettings, icon: "requests" },
      ]}
      saveLocale={saveLocale}
      accountAction={
        <AdminLogout locale={locale} onEnded={() => setEnded(true)} />
      }
    >
      {children}
    </WorkspaceShell>
  );
}
