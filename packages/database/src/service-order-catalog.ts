import type { Prisma } from "../generated/client/index.js";

// Catalog presence, not a reservation or available quantity guarantee.
export function orderCatalogFilter(
  regionId: string,
  companyId: string | null,
): Prisma.EquipmentCategoryWhereInput {
  return {
    active: true,
    equipment: {
      some: {
        status: "ACTIVE",
        ...(companyId === null
          ? {
              company: {
                status: "ACTIVE",
                owner: { role: "COMPANY_OWNER", status: "ACTIVE" },
                regions: { some: { regionId } },
              },
            }
          : { companyId }),
      },
    },
  };
}
