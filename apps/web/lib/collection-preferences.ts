export type CardSize = "lg" | "md" | "sm";
export type CollectionPreferences = {
  size: CardSize;
  mode: "cards" | "list";
  pageSize: number;
  filters: Record<string, string>;
};
export const defaultCollectionPreferences: CollectionPreferences = {
  size: "md",
  mode: "cards",
  pageSize: 20,
  filters: {},
};
export const sizeKey = "actiwave.card-size:v2";
export const viewKey = (scope: string) => `actiwave.collection:${scope}:v2`;
const validSize = (v: unknown): v is CardSize =>
  v === "lg" || v === "md" || v === "sm";
export function readCollectionPreferences(
  storage: Pick<Storage, "getItem">,
  scope: string,
): CollectionPreferences {
  try {
    const legacy = JSON.parse(
      storage.getItem("actiwave.projects-view:v1") ?? "null",
    );
    const local = JSON.parse(storage.getItem(viewKey(scope)) ?? "null");
    const shared = storage.getItem(sizeKey);
    const size = validSize(shared)
      ? shared
      : validSize(legacy?.size)
        ? legacy.size
        : "md";
    const pageSize =
      local?.pageSize ?? (scope === "projects" ? legacy?.pageSize : 20);
    const filters =
      local?.filters &&
      typeof local.filters === "object" &&
      !Array.isArray(local.filters)
        ? (Object.fromEntries(
            Object.entries(local.filters).filter(
              ([, v]) => typeof v === "string",
            ),
          ) as Record<string, string>)
        : {};
    return {
      size,
      mode: local?.mode === "list" ? "list" : "cards",
      pageSize: [10, 20, 50].includes(pageSize) ? pageSize : 20,
      filters,
    };
  } catch {
    return { ...defaultCollectionPreferences };
  }
}
