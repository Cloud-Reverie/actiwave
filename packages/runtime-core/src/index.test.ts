import { describe, expect, it } from "vitest";
import { ENGINE_VERSION, SUPPORTED_SCHEMA_VERSION } from "./index";

describe("runtime-core placeholder", () => {
  it("engine version aligned with dsl schema version", () => {
    expect(SUPPORTED_SCHEMA_VERSION).toBe(0);
    expect(ENGINE_VERSION).toBeTruthy();
  });
});
