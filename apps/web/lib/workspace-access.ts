import "server-only";

import { cache } from "react";
import { readCabinetAccess } from "./cabinet-access";

// Share only within a single server render, never across requests or users.
export const readWorkspaceAccess = cache(readCabinetAccess);
