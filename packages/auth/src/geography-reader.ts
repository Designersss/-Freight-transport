import type { z } from "zod";
import type { geographySearchOutput } from "./contracts.js";

type SearchOutput = z.infer<typeof geographySearchOutput>;

export interface GeographyReader {
  searchRegions(query: string, offset: number): Promise<SearchOutput>;
  searchLocalities(
    regionId: string,
    query: string,
    offset: number,
  ): Promise<SearchOutput>;
}
