import { describe, expect, it } from "vitest";
import { AssetRef, SCHEMA_VERSION } from "./index";

describe("dsl placeholder", () => {
  it("exports schema version", () => {
    expect(SCHEMA_VERSION).toBe(0);
  });

  it("AssetRef parses a valid ref", () => {
    expect(AssetRef.parse({ assetId: "ast_001" })).toEqual({ assetId: "ast_001" });
    expect(AssetRef.safeParse({ variant: "night" }).success).toBe(false);
  });
});
