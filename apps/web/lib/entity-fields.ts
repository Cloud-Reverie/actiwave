/**
 * 设定条目拍平成一个个字段(自动保存用,entity-draft.ts):哪些字段、怎么比、提交时怎么拼回去。
 * text/… 是结构化设定(身份、年龄……),gen/<格子>/… 是那一格的出图设置;这两组服务端是整组(整格)替换,提交时把同组的一起带上。
 */
import type { CodexEntityInfo, CodexEntityUpdateInput, CodexImages } from "@actiwave/api";
import { codexImageSlot, ENTITY_FACT_FIELDS, type CodexImageGen, type CodexImagePrompt } from "@actiwave/dsl";
import type { DraftServer } from "./entity-draft";
import { playerDraftError, playerDraftOf, playerOfDraft, samePlayer, type PlayerDraft } from "./entity-player";

export const textField = (key: string) => `text/${key}`;
export const genField = (slot: string, key: "prompt" | "modelKey" | "count") => `gen/${slot}/${key}`;

export function serverOfEntity(e: CodexEntityInfo): DraftServer {
  return {
    revision: e.revision,
    fields: {
      name: e.name,
      profile: e.profile,
      visualPrompt: e.visualPrompt,
      voice: e.voice ?? null,
      player: playerDraftOf(e.player),
      ...Object.fromEntries(ENTITY_FACT_FIELDS[e.type].map((f) => [textField(f.key), e.text?.[f.key] ?? ""])),
    },
  };
}

export function serverOfImages(type: CodexEntityInfo["type"], images: CodexImages): DraftServer {
  return {
    revision: images.revision,
    fields: Object.fromEntries(
      images.slots.flatMap((s) => [
        [genField(s.slot, "prompt"), s.prompt],
        [genField(s.slot, "modelKey"), s.modelKey],
        [genField(s.slot, "count"), s.count === codexImageSlot(type, s.slot)?.count ? null : s.count],
      ]),
    ),
  };
}

export function sameField(field: string, a: unknown, b: unknown): boolean {
  if (field === "player") return samePlayer(a as PlayerDraft, b as PlayerDraft);
  if (field.endsWith("/prompt")) return promptText(a) === promptText(b);
  if (typeof a === "string" && typeof b === "string") return a.trim() === b.trim();
  return (a ?? null) === (b ?? null);
}
const promptText = (v: unknown) => { const p = v as CodexImagePrompt | null; return p ? `${p.src}:${p.text.trim()}` : ""; };

export function fieldProblem(field: string, value: unknown): string | null {
  if (field === "name") return String(value).trim() ? null : "名字不能空着";
  if (field === "player") return playerDraftError(value as PlayerDraft);
  return null;
}

/** 改过的字段 → 更新请求 */
export function patchOf(type: CodexEntityInfo["type"], changed: readonly string[], value: (field: string) => unknown): Omit<CodexEntityUpdateInput, "baseRevision"> {
  const patch: Omit<CodexEntityUpdateInput, "baseRevision"> = {};
  const str = (f: string) => String(value(f) ?? "").trim();
  if (changed.includes("name")) patch.name = str("name");
  if (changed.includes("profile")) patch.profile = str("profile");
  if (changed.includes("visualPrompt")) patch.visualPrompt = str("visualPrompt");
  if (changed.includes("voice")) patch.voice = (value("voice") as string | null) || null;
  if (changed.includes("player")) patch.player = playerOfDraft(value("player") as PlayerDraft);
  if (changed.some((f) => f.startsWith("text/"))) patch.text = Object.fromEntries(ENTITY_FACT_FIELDS[type].map((f) => [f.key, str(textField(f.key))]));
  const slots = new Set(changed.filter((f) => f.startsWith("gen/")).map((f) => f.split("/")[1]!));
  if (slots.size > 0) {
    patch.gen = Object.fromEntries([...slots].map((slot) => {
      const prompt = value(genField(slot, "prompt")) as CodexImagePrompt | null;
      const modelKey = value(genField(slot, "modelKey")) as string | null;
      const count = value(genField(slot, "count")) as number | null;
      const gen: CodexImageGen = { ...(prompt ? { prompt } : {}), ...(modelKey ? { modelKey } : {}), ...(count ? { count } : {}) };
      return [slot, Object.keys(gen).length > 0 ? gen : null];
    }));
  }
  return patch;
}

/** 冲突框里两个值怎么显示 */
export function shownField(field: string, value: unknown): string {
  if (field === "player") {
    const p = value as PlayerDraft;
    return [p.visible ? "" : "不放进图鉴", p.title, p.intro, p.bio, p.aliases].filter(Boolean).join("\n") || "（空）";
  }
  if (field.endsWith("/prompt")) return (value as CodexImagePrompt | null)?.text ?? "（跟随档案）";
  return String(value ?? "").trim() || "（空）";
}
