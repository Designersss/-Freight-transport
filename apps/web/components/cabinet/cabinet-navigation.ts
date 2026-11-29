import type { publicProfile } from "@freight/auth/contracts";
import { type Locale, messages } from "@freight/i18n";
import type { WorkspaceIconName } from "@freight/ui";
import type { z } from "zod";

type Profile = z.infer<typeof publicProfile>;
type WorkspaceMessage = keyof (typeof messages)["ru"]["workspace"];
type Item = readonly [WorkspaceMessage, WorkspaceIconName];

const sections = {
  COMPANY_OWNER: [
    ["exchange", "inbox"],
    ["requests", "requests"],
    ["calendar", "calendar"],
    ["equipment", "equipment"],
    ["drivers", "users"],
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
    ["calendar", "calendar"],
    ["companies", "company"],
    ["earnings", "wallet"],
  ],
} satisfies Record<Profile["role"], readonly Item[]>;

export function cabinetSections(locale: Locale, role: Profile["role"]) {
  const t = messages[locale].workspace;
  return sections[role].map(([key, icon]) => ({ label: t[key], icon }));
}
