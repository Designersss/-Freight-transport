import type { z } from "zod";
import type { companySettingsInput, ownedCompany } from "./contracts.js";

type Company = z.infer<typeof ownedCompany>;
type Settings = z.infer<typeof companySettingsInput>;

type Mutation =
  | { outcome: "saved"; company: Company }
  | {
      outcome:
        | "invalid-name"
        | "invalid-regions"
        | "denied"
        | "not-found"
        | "blocked";
    };

export interface CompanyDirectory {
  readCompany(ownerUserId: string): Promise<Company | null>;
  updateCompany(ownerUserId: string, input: Settings): Promise<Mutation>;
}
