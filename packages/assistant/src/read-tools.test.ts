import { describe, expect, it } from "vitest";
import type { Project } from "@actiwave/dsl";
// 仓库自带的示范作品《雾都疑云》(双剧情线、三结局)
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { READ_TOOLS, codexGet, shotGet, storyGet, workOverview, workSearch, workValidate } from "./read-tools";
import { ToolInputError, parseInput, toJsonSchema } from "./tools";

const view = { project: DEMO_PROJECT };
const parse = <T>(text: string) => JSON.parse(text) as T;

describe("读类工具(示范作品)", () => {
  it("work_overview:剧情线、结局、人物表和校验摘要", () => {
    const out = workOverview({}, view);
    const data = parse<{ title: string; storylines: Array<{ id: string; endings: unknown[] }>; characters: Array<{ name: string }>; validation: { errors: number } }>(out.text);
    expect(data.title).toBe("雾都疑云");
    expect(data.storylines.map((l) => l.id)).toEqual(["line_shen", "line_gu"]);
    expect(data.storylines.every((l) => l.endings.length > 0)).toBe(true);
    expect(data.characters.map((c) => c.name)).toContain("沈砚");
    expect(data.validation.errors).toBe(0);
    expect(out.summary).toMatch(/看了作品概况/);
  });

  it("story_get:多条线时先列出;指定后给出每个结局的最短路线和条件", () => {
    const list = parse<{ storylines: unknown[]; hint: string }>(storyGet({}, view).text);
    expect(list.storylines.length).toBe(2);
    expect(list.hint).toMatch(/storyline/);
    const out = parse<{ endings: Array<{ ending: string; path: string[] }>; edges: Array<{ condition?: string }> }>(storyGet({ storyline: "沈砚线" }, view).text);
    expect(out.endings.length).toBeGreaterThanOrEqual(2);
    expect(out.endings.every((e) => e.path[0] === "开始")).toBe(true);
    expect(out.edges.some((e) => e.condition && /clues|线索|trust/.test(e.condition))).toBe(true);
  });

  it("story_get:找不到剧情线时列出现有的,方便照着改", () => {
    expect(() => storyGet({ storyline: "不存在" }, view)).toThrow(ToolInputError);
    try { storyGet({ storyline: "不存在" }, view); } catch (e) { expect((e as Error).message).toMatch(/line_shen/); }
  });

  it("shot_get:按标题或 id 读,带台词 id、选择卡锚在第几拍;full 才带镜头字段", () => {
    const first = DEMO_PROJECT.shots[0]!;
    const brief = parse<{ shots: Array<{ id: string; beats: Array<{ beat: number; lines: Array<{ id: string }>; shotSize?: string }> }> }>(
      shotGet({ shots: [first.title ?? first.id], detail: "brief" }, view).text);
    expect(brief.shots[0]!.id).toBe(first.id);
    expect(brief.shots[0]!.beats[0]!.beat).toBe(1);
    expect(brief.shots[0]!.beats.flatMap((b) => b.lines).length).toBeGreaterThan(0);
    expect(brief.shots[0]!.beats[0]!.shotSize).toBeUndefined();
    const full = parse<{ shots: Array<{ beats: Array<{ shotSize?: string }> }> }>(shotGet({ shots: [first.id], detail: "full" }, view).text);
    expect(full.shots[0]!.beats[0]!.shotSize).toBeDefined();
    const withChoice = DEMO_PROJECT.shots.find((s) => s.choices.length)!;
    const c = parse<{ shots: Array<{ choices: Array<{ afterBeat: number; options: Array<{ label: string }> }> }> }>(shotGet({ shots: [withChoice.id], detail: "brief" }, view).text);
    expect(typeof c.shots[0]!.choices[0]!.afterBeat).toBe("number");
    expect(c.shots[0]!.choices[0]!.options.length).toBeGreaterThanOrEqual(2);
  });

  it("shot_get:部分找不到时照常返回找到的,并列出没找到的", () => {
    const out = parse<{ shots: unknown[]; notFound: string[] }>(shotGet({ shots: [DEMO_PROJECT.shots[0]!.id, "nope"], detail: "brief" }, view).text);
    expect(out.shots.length).toBe(1);
    expect(out.notFound).toEqual(["nope"]);
  });

  it("codex_get:按名称读人物,带口吻、变量和说话的分镜", () => {
    const out = parse<{ entities: Array<{ name: string; profile: string; variables: Array<{ key: string }>; speaksIn: unknown[] }> }>(codexGet({ entities: ["顾晚秋"] }, view).text);
    const gu = out.entities[0]!;
    expect(gu.name).toBe("顾晚秋");
    expect(gu.profile.length).toBeGreaterThan(0);
    expect(gu.variables.map((v) => v.key)).toContain("trust");
    expect(gu.speaksIn.length).toBeGreaterThan(0);
  });

  it("work_search:按词找到台词位置;按说话人列出;旁白单独归类;能翻页", () => {
    const hits = parse<{ total: number; hits: Array<{ kind: string; shot?: { id: string }; beat?: number; lineId?: string }> }>(
      workSearch(parseInput(READ_TOOLS[1]!.spec, { query: "雾" }), view).text);
    expect(hits.total).toBeGreaterThan(0);
    expect(hits.hits.some((h) => h.kind === "narration" && h.lineId)).toBe(true);
    const bySpeaker = parse<{ total: number; hits: Array<{ speaker: string }> }>(
      workSearch(parseInput(READ_TOOLS[1]!.spec, { speaker: "沈砚" }), view).text);
    expect(bySpeaker.total).toBeGreaterThan(0);
    expect(bySpeaker.hits.every((h) => h.speaker === "沈砚")).toBe(true);
    const page = parse<{ hits: unknown[]; next?: string }>(workSearch(parseInput(READ_TOOLS[1]!.spec, { query: "雾", limit: 1 }), view).text);
    expect(page.hits.length).toBe(1);
    if (hits.total > 1) expect(page.next).toMatch(/offset=1/);
    expect(() => workSearch(parseInput(READ_TOOLS[1]!.spec, {}), view)).toThrow(ToolInputError);
  });

  it("work_validate:示范作品通过;弄坏一条连线后报错并带位置", () => {
    expect(parse<{ ok: boolean }>(workValidate({}, view).text).ok).toBe(true);
    const broken = structuredClone(DEMO_PROJECT) as Project;
    broken.storylines[0]!.graph.edges.push({ from: "nowhere", to: "nowhere2" });
    const out = parse<{ ok: boolean; errors: Array<{ at: string; message: string }> }>(workValidate({}, { project: broken }).text);
    expect(out.ok).toBe(false);
    expect(out.errors.length).toBeGreaterThan(0);
  });

  it("参数模式:每个工具都生成 JSON Schema;多余参数被拒绝并给出能照着改的提示", () => {
    for (const t of READ_TOOLS) {
      const schema = toJsonSchema(t.spec.input);
      expect(schema.type).toBe("object");
      expect(schema).not.toHaveProperty("$schema");
    }
    expect(() => parseInput(READ_TOOLS[3]!.spec, { shots: [] })).toThrow(/参数不对/);
    expect(() => parseInput(READ_TOOLS[0]!.spec, { workId: "x" })).toThrow(ToolInputError);
    expect(READ_TOOLS.map((t) => t.spec.name)).toEqual(["work_overview", "work_search", "story_get", "shot_get", "codex_get", "work_validate"]);
  });
});
