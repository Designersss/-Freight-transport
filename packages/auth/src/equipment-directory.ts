import type { z } from "zod";
import type {
  equipmentCategoryOutput,
  equipmentCategoryPage,
} from "./contracts.js";

type Category = z.infer<typeof equipmentCategoryOutput>;
type Page = z.infer<typeof equipmentCategoryPage>;
type Names = Pick<Category, "nameRu" | "nameEn">;
type Mutation =
  | { outcome: "saved"; category: Category }
  | { outcome: "conflict" | "not-found" };

export interface EquipmentDirectory {
  listCategories(
    activeOnly: boolean,
    query: string,
    offset: number,
  ): Promise<Page>;
  createCategory(names: Names): Promise<Mutation>;
  renameCategory(id: string, names: Names): Promise<Mutation>;
  setCategoryActive(id: string, active: boolean): Promise<Mutation>;
}
