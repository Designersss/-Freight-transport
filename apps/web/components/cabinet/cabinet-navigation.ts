import type { publicProfile } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import type { WorkspaceIconName, WorkspaceSection } from "@freight/ui";
import type { z } from "zod";

type Profile = z.infer<typeof publicProfile>;
type WorkspaceMessage = keyof (typeof messages)["ru"]["workspace"];
type Item = readonly [WorkspaceMessage, WorkspaceIconName, string?];

const sections = {
  COMPANY_OWNER: [
    ["exchange", "inbox"],
    ["requests", "requests"],
    ["calendar", "calendar", "/calendar"],
    ["company", "company", "/company"],
    ["equipment", "equipment", "/equipment"],
    ["drivers", "users", "/drivers"],
    ["finances", "wallet"],
    ["analytics", "chart"],
  ],
  DISPATCHER: [
    ["requests", "requests"],
    ["calendar", "calendar"],
  ],
  DRIVER: [
    ["availableRequests", "inbox"],
    ["jobs", "requests"],
    ["calendar", "calendar", "/calendar"],
    ["companies", "company", "/companies"],
    ["earnings", "wallet"],
  ],
} satisfies Record<Profile["role"], readonly Item[]>;

export function cabinetSections(locale: Locale, role: Profile["role"]) {
  const t = messages[locale].workspace;
  const items: readonly Item[] = sections[role];
  return items.map(
    ([key, icon, href]): WorkspaceSection => ({
      label: t[key],
      icon,
      ...(href ? { href } : {}),
    }),
  );
}
