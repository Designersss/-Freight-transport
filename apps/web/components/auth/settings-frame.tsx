import { type Locale, messages } from "@freight/i18n";
import {
  Button,
  PageLayout,
  WorkspaceIcon,
  type WorkspaceIconName,
} from "@freight/ui";
import { Link } from "@freight/ui/navigation";
import type { ReactNode } from "react";

export type AccountSection =
  | "profile"
  | "company"
  | "security"
  | "telegram"
  | "sessions"
  | "preferences";

export function SettingsFrame({
  locale,
  section,
  owner,
  children,
}: {
  locale: Locale;
  section: AccountSection;
  owner: boolean;
  children: ReactNode;
}) {
  const t = messages[locale].auth;
  const items: {
    id: AccountSection;
    label: string;
    icon: WorkspaceIconName;
  }[] = [
    { id: "profile", label: t.settingsProfile, icon: "profile" },
    ...(owner
      ? [
          {
            id: "company",
            label: messages[locale].workspace.company,
            icon: "company",
          } as const,
        ]
      : []),
    { id: "security", label: t.settingsSecurity, icon: "security" },
    { id: "telegram", label: t.settingsTelegram, icon: "telegram" },
    { id: "sessions", label: t.settingsSessions, icon: "sessions" },
    { id: "preferences", label: t.settingsPreferences, icon: "preferences" },
  ];
  const active = items.find((item) => item.id === section);
  return (
    <PageLayout title={t.accountTitle}>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[224px_minmax(0,1fr)]">
        <nav
          aria-label={t.settingsNavigation}
          className="grid min-w-0 grid-cols-2 gap-1 rounded-xl bg-card p-2 lg:grid-cols-1"
        >
          {items.map((item) => (
            <Button
              key={item.id}
              asChild
              variant={section === item.id ? "secondary" : "ghost"}
              className="h-auto min-h-9 justify-start whitespace-normal text-left"
            >
              <Link
                href={
                  item.id === "profile" ? "/account" : `/account/${item.id}`
                }
                aria-current={section === item.id ? "page" : undefined}
                prefetch={false}
              >
                <WorkspaceIcon name={item.icon} />
                <span className="min-w-0">{item.label}</span>
              </Link>
            </Button>
          ))}
        </nav>
        <div className="flex min-w-0 max-w-3xl flex-col gap-4">
          {active && <h2 className="font-semibold text-lg">{active.label}</h2>}
          {children}
        </div>
      </div>
    </PageLayout>
  );
}
