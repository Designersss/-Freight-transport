import { Prisma } from "../generated/client/index.js";
import type { DatabaseClient } from "./index.js";

const select = { id: true, nameRu: true, nameEn: true, active: true };
const pageSize = 100;

export async function listEquipmentCategories(
  database: DatabaseClient,
  activeOnly: boolean,
  query = "",
  offset = 0,
) {
  const value = query.trim();
  if (
    value.length > 100 ||
    value.includes("\0") ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset > 10000
  ) {
    throw new Error("Invalid category search");
  }
  const filter = {
    contains: value.replace(/[\\%_]/g, "\\$&"),
    mode: "insensitive" as const,
  };
  const items = await database.equipmentCategory.findMany({
    where: {
      ...(activeOnly ? { active: true } : {}),
      OR: [{ nameRu: filter }, { nameEn: filter }],
    },
    select,
    orderBy: [{ nameRu: "asc" }, { id: "asc" }],
    skip: offset,
    take: pageSize + 1,
  });
  return { items: items.slice(0, pageSize), hasMore: items.length > pageSize };
}

interface CategoryNames {
  nameRu: string;
  nameEn: string;
}

function normalizeName(name: string) {
  if (/\p{Cc}/u.test(name)) throw new Error("Invalid category name");
  const value = name.trim().replace(/\s+/gu, " ");
  if (!value || value.length > 120) throw new Error("Invalid category name");
  return value;
}

function normalizeNames(names: CategoryNames) {
  return {
    nameRu: normalizeName(names.nameRu),
    nameEn: normalizeName(names.nameEn),
  };
}

function categoryError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return { outcome: "conflict" as const };
    if (error.code === "P2025") return { outcome: "not-found" as const };
  }
  throw error;
}

export async function createEquipmentCategory(
  database: DatabaseClient,
  names: CategoryNames,
) {
  try {
    const category = await database.equipmentCategory.create({
      data: normalizeNames(names),
      select,
    });
    return { outcome: "saved" as const, category };
  } catch (error) {
    return categoryError(error);
  }
}

export async function renameEquipmentCategory(
  database: DatabaseClient,
  id: string,
  names: CategoryNames,
) {
  try {
    const category = await database.equipmentCategory.update({
      where: { id },
      data: normalizeNames(names),
      select,
    });
    return { outcome: "saved" as const, category };
  } catch (error) {
    return categoryError(error);
  }
}

export async function setEquipmentCategoryActive(
  database: DatabaseClient,
  id: string,
  active: boolean,
) {
  try {
    const category = await database.equipmentCategory.update({
      where: { id },
      data: { active },
      select,
    });
    return { outcome: "saved" as const, category };
  } catch (error) {
    return categoryError(error);
  }
}
