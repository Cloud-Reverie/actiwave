import { describe, expect, it } from "vitest";
import { cleanEntityText, entityFacts, entityFactsLine, entityProfileText } from "./entity-facts";

const shen = { type: "character" as const, profile: "  寡言的侦探。 ", text: { identity: "私家侦探", age: "三十出头", personality: "冷静", quote: "「雾会散的。」", mood: "旧键" } };

describe("entity facts", () => {
  it("lists filled fields in field order and can keep only visual ones", () => {
    expect(entityFacts(shen).map((f) => f.field.key)).toEqual(["identity", "age", "personality", "quote"]);
    expect(entityFactsLine(shen, { visualOnly: true })).toBe("身份:私家侦探;年龄:三十出头");
  });

  it("puts structured facts before the free-text profile for narrative prompts", () => {
    expect(entityProfileText(shen)).toBe("身份:私家侦探;年龄:三十出头;性格:冷静;经典台词:「雾会散的。」\n寡言的侦探。");
    expect(entityProfileText({ type: "item", profile: "", text: { identity: "x" } })).toBe("");
  });

  it("cleans input: known keys only, trimmed, capped, unknown previous keys kept", () => {
    expect(cleanEntityText("character", { identity: "  侦探 ", age: "", personality: "冷".repeat(200), bogus: "x" }, { mood: "旧键", age: "老值" })).toEqual({
      mood: "旧键",
      identity: "侦探",
      personality: "冷".repeat(120),
    });
    expect(cleanEntityText("scene", { location: " " })).toBeUndefined();
    expect(cleanEntityText("scene", null, { location: "法租界" })).toBeUndefined();
  });
});
