import { describe, expect, it } from "vitest";
// 仓库自带的示范作品《雾都疑云》
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import type { WorkCopy } from "./changeset";
import { directApplicable, isTextChange } from "./direct";
import { EDIT_TOOLS, runEdit, type EditState } from "./edit-tools";
import { L10N_EDIT_TOOLS } from "./l10n-tools";
import { AssistantMemoSchema, applyMemo, memoBlock, memoChangedNote, memoOutput, memoSaveSpec } from "./memo";
import { composeUserMessage } from "./prompt";
import { STRUCTURE_TOOLS } from "./structure-tools";
import { toJsonSchema } from "./tools";

describe("创作备忘", () => {
  it("先去掉再追加,同一句不重复记;按第几条或原话去掉", () => {
    const r = applyMemo("全篇用第二人称\n顾晚秋说话不带语气词", { add: ["沈砚不说脏话", "全篇用第二人称"], remove: [2] });
    expect(r).toEqual({ memo: "全篇用第二人称\n沈砚不说脏话", added: ["沈砚不说脏话"], removed: ["顾晚秋说话不带语气词"] });
    expect(applyMemo(r.memo, { remove: ["沈砚不说脏话"] }).memo).toBe("全篇用第二人称");
    expect(() => applyMemo(r.memo, { remove: [5] })).toThrow(/备忘里没有/);
    expect(() => applyMemo(r.memo, { add: ["全篇用第二人称"] })).toThrow(/已经有了/);
    expect(() => applyMemo("", {})).toThrow(/add 或 remove/);
    const full = Array.from({ length: 20 }, (_v, i) => `约定 ${i + 1}`).join("\n");
    expect(() => applyMemo(full, { add: ["再来一条"] })).toThrow(/最多 20 条/);
  });

  it("工具结果带编号的整份备忘;对话开头和改了之后的说明", () => {
    const out = memoOutput({ memo: "全篇用第二人称", added: ["全篇用第二人称"], removed: [] });
    expect(JSON.parse(out.text).memo).toEqual(["1. 全篇用第二人称"]);
    expect(out.summary).toBe("备忘:记下 全篇用第二人称");
    expect(memoBlock("")).toBeUndefined();
    expect(memoBlock("全篇用第二人称")).toContain("1. 全篇用第二人称");
    expect(memoChangedNote("")).toBe("用户清空了这部作品的创作备忘。");
    expect(toJsonSchema(memoSaveSpec.input)).toMatchObject({ type: "object" });
  });

  it("界面上改的备忘按行整理并检查上限", () => {
    expect(AssistantMemoSchema.parse("  一 \n\n 二 ")).toBe("一\n二");
    expect(AssistantMemoSchema.safeParse(Array.from({ length: 21 }, (_v, i) => `${i}`).join("\n")).success).toBe(false);
    expect(AssistantMemoSchema.safeParse("长".repeat(101)).success).toBe(false);
  });

  it("用户消息:备忘跟在作品上下文后面,直接应用写进界面线索", () => {
    const text = composeUserMessage({ workContext: "<work_context/>", memo: memoBlock("全篇用第二人称"), direct: true, text: "改一下" });
    expect(text.indexOf("<memo>")).toBeGreaterThan(text.indexOf("<work_context/>"));
    expect(text).toContain("<ui_context>\n用户开着「直接应用」");
    expect(composeUserMessage({ text: "改一下" })).toBe("改一下");
  });
});

describe("直接应用:只有全是文字修改的一批才自动应用", () => {
  const base: WorkCopy = { project: DEMO_PROJECT, boards: {} };
  const start = (): EditState => ({ base, work: base, staged: [] });
  const tool = (name: string) => [...EDIT_TOOLS, ...STRUCTURE_TOOLS, ...L10N_EDIT_TOOLS].find((t) => t.spec.name === name)!;
  const edit = (name: string, input: unknown, state = start()) => runEdit(tool(name), tool(name).spec.input.parse(input), state).state;
  const shot = DEMO_PROJECT.shots.find((s) => s.id === "s1_shen")!;
  const line = shot.beats[0]!.dialogue[0]!;

  it("改台词、情节、简介、图鉴资料算文字修改", () => {
    const s = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: line.id, text: "站住!" }, { action: "set_beat", beat: 1, description: "雾更浓了" }] });
    const s2 = edit("codex_edit", { edits: [{ action: "update", entity: "沈砚", profile: "冷静的探长" }] }, s);
    expect(s2.staged.every(isTextChange)).toBe(true);
    expect(directApplicable(s2.staged)).toBe(true);
    expect(directApplicable([])).toBe(false);
  });

  it("改说话人、增删台词、改名、剧情图改动都不算", () => {
    const speaker = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: line.id, speaker: "顾晚秋" }] });
    expect(directApplicable(speaker.staged)).toBe(false);
    const added = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "add_line", beat: 1, speaker: "沈砚", text: "嗯。" }] });
    expect(directApplicable(added.staged)).toBe(false);
    const renamed = edit("codex_edit", { edits: [{ action: "update", entity: "沈砚", name: "沈岩" }] });
    expect(directApplicable(renamed.staged)).toBe(false);
    const mixed = edit("shot_edit", { shot: "s1_shen", edits: [{ action: "set_line", line: line.id, text: "站住!" }] }, renamed);
    expect(directApplicable(mixed.staged)).toBe(false);
  });
});
