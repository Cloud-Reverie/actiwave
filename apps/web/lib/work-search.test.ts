import { describe, expect, it } from "vitest";
import { searchWork } from "./work-search";

const entities = [
  { slug: "shen_yan", type: "character" as const, name: "沈砚", player: { title: "私家侦探", aliases: ["沈先生"] } },
  { slug: "gu_wanqiu", type: "character" as const, name: "顾晚秋", player: { title: "申报社记者" } },
  { slug: "fog_alley", type: "scene" as const, name: "雾巷", player: null },
];
const appearances = {
  shots: [
    { slug: "s0_prologue", title: "雾都·序幕", entities: [], lines: ["line_gu"] },
    { slug: "s1_gu", title: "雾夜现场·顾晚秋", entities: [], lines: [] },
  ],
  lines: [{ slug: "line_gu", title: "顾晚秋线" }],
};

describe("searchWork", () => {
  it("returns nothing for a blank query", () => {
    expect(searchWork("p", "  ", entities, appearances)).toEqual([]);
  });

  it("finds entities by name, alias and title, and links to their detail", () => {
    expect(searchWork("p", "沈", entities, appearances).map((h) => h.label)).toEqual(["沈砚"]);
    const alias = searchWork("p", "沈先生", entities, appearances)[0]!;
    expect(alias).toMatchObject({ label: "沈砚", hint: "别称 沈先生", href: "/create/projects/p/codex?type=character&entity=shen_yan" });
    expect(searchWork("p", "记者", entities, appearances)[0]).toMatchObject({ label: "顾晚秋", hint: "申报社记者" });
  });

  it("groups by kind (people, scenes, then shots) and links shots with their storyline", () => {
    const hits = searchWork("p", "雾", entities, appearances);
    expect(hits.map((h) => [h.kind, h.label])).toEqual([
      ["scene", "雾巷"],
      ["shot", "雾都·序幕"],
      ["shot", "雾夜现场·顾晚秋"],
    ]);
    expect(hits[1]!.href).toBe("/create/projects/p/graph/shot/s0_prologue?storyline=line_gu");
    expect(hits[2]!.href).toBe("/create/projects/p/graph/shot/s1_gu");
  });

  it("ranks exact and prefix matches first", () => {
    const hits = searchWork("p", "顾晚秋", entities, appearances);
    expect(hits[0]).toMatchObject({ kind: "character", label: "顾晚秋" });
  });
});
