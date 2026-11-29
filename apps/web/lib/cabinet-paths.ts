import type { publicRole } from "@freight/auth/contracts";
import type { z } from "zod";

type Role = z.infer<typeof publicRole>;

export const cabinetApiPaths = {
  COMPANY_OWNER: "/cabinet/company-owner",
  DISPATCHER: "/cabinet/dispatcher",
  DRIVER: "/cabinet/driver",
} as const satisfies Record<Role, string>;

