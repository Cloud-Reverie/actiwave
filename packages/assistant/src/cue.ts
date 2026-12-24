/**
 * 界面线索(ADR-086):用户说这句话时停在哪里、选中了什么、在改哪种译文,附在这句话的开头。
 * 网页只传标识(契约里的 AssistantCueSchema);名字、第几拍、接在哪里在这里按最新的作品查出来,
 * 查不到的不写(刚删掉的、还没存上的),宁可少说也不说错。只写位置,不写内容:内容由模型用工具读最新的。
 */
import { joinShotDoc, shotCanvas, wiredVideoBeat, type CanvasNode } from "@actiwave/canvas-model";
import { varKeyOf, type Project, type Shot } from "@actiwave/dsl";
import type { WorkCopy } from "./changeset";
import { variableLabel } from "./edit-refs";
import { clip } from "./format";
import { langName } from "./l10n";

export interface UiCueItem {
  kind: string;
  id: string;
  /** 在哪一镜里;不给就是打开着的那一镜 */
  shot?: string;
}

export interface UiCue {
  page?: string;
  storyline?: string;
  chapter?: string;
  shot?: string;
  selected?: UiCueItem[];
  language?: string;
}

const ENTITY_KIND: Record<string, string> = { character: "人物", scene: "场景", item: "道具" };

/** 名字写进线索:压成一行、太长截断 */
const quoted = (name: string) => `「${clip(name.replace(/\s+/g, " ").trim(), 40)}」`;
const named = (name: string | undefined, id: string) => `${quoted(name?.trim() || id)}(id ${id})`;

/** 线索的几行;work 为 null = 不在作品里,只有页面名 */
export function cueLines(cue: UiCue | undefined, work: CueWork | null): string[] {
  if (!cue) return [];
  const lines: string[] = cue.page ? [`当前页面:${cue.page.replace(/\s+/g, " ")}`] : [];
  if (!work) return lines;
  const { project } = work;
  const shotOf = (id: string | undefined) => (id ? project.shots.find((s) => s.id === id) : undefined);

  const line = project.storylines.find((l) => l.id === cue.storyline);
  if (line) lines.push(`剧情线:${named(line.title, line.id)}`);

  const chapter = project.chapters?.find((c) => c.id === cue.chapter);
  // 章节路线页上选中的是一站,剧情画布上是「只看本章」
  if (chapter) lines.push(`${cue.page === "章节路线" ? "选中的章" : "只看章节"}:${named(chapter.title, chapter.id)}`);
  else if (cue.chapter === "loose") lines.push("只看还没分章的分镜");

  const open = shotOf(cue.shot);
  if (open) lines.push(`打开着的分镜:${named(open.title, open.id)}`);

  const selected = selectedText(cue.selected ?? [], work, open);
  if (selected) lines.push(selected);

  if (cue.language && work.l10n?.targets.some((t) => t.lang === cue.language)) lines.push(`正在编辑的译文:${langName(cue.language)}(${cue.language})`);
  return lines;
}

type CueWork = Pick<WorkCopy, "project" | "boards" | "l10n">;

function selectedText(items: UiCueItem[], work: CueWork, open: Shot | undefined): string | null {
  // 选中的就是打开着的这一镜(本镜属性):上一行已经写了
  const rest = items.filter((i) => !(i.kind === "shot" && i.id === open?.id));
  if (rest.length > 1 && rest.every((i) => i.kind === "beat")) return beatsText(rest, work.project, open);
  const texts = rest.flatMap((i) => itemText(i, work, open) ?? []);
  if (!texts.length) return null;
  return texts.length === 1 ? `选中:${texts[0]}` : `选中 ${texts.length} 个:${texts.join("、")}`;
}

/** 一次挑了好几拍:按作品里分镜和拍的先后,合成「哪一镜第几拍」 */
function beatsText(items: UiCueItem[], project: Project, open: Shot | undefined): string | null {
  const wanted = new Set(items.map((i) => `${i.shot ?? open?.id}/${i.id}`));
  let count = 0;
  const parts = project.shots.flatMap((s) => {
    const nos = s.beats.flatMap((b, i) => (wanted.has(`${s.id}/${b.id}`) ? [i + 1] : []));
    count += nos.length;
    return nos.length ? [`分镜${named(s.title, s.id)}第 ${nos.join("、")} 拍`] : [];
  });
  return count ? `选中 ${count} 拍:${parts.join(";")}` : null;
}

function itemText(item: UiCueItem, work: CueWork, open: Shot | undefined): string | null {
  const { project } = work;
  switch (item.kind) {
    case "start":
      return "这条剧情线的开始";
    case "shot":
    case "ending": {
      const shot = project.shots.find((s) => s.id === item.id);
      if (!shot) return null;
      const what = named(shot.title, shot.id);
      // 在一镜的画布里选中别的分镜:那是画布两头的入口、出口
      if (open) return `画布上通往别处的入口或出口,那一头是分镜${what}`;
      return `${item.kind === "ending" ? "结局" : "分镜"}${what}`;
    }
    case "entity": {
      const e = project.codex.find((c) => c.id === item.id);
      return e ? `${ENTITY_KIND[e.type] ?? "设定"}${named(e.name, e.id)}` : null;
    }
    case "variable": {
      const v = project.variables.find((x) => varKeyOf(x.entity, x.key) === item.id);
      return v ? `变量${quoted(variableLabel(project, v))}` : null;
    }
  }
  const shot = item.shot ? project.shots.find((s) => s.id === item.shot) : open;
  if (!shot) return null;
  // 打开着的那一镜上一行写过了,别的要说清是哪一镜
  const where = shot === open ? "" : `分镜${named(shot.title, shot.id)}`;
  const beatNo = (id: string) => shot.beats.findIndex((b) => b.id === id) + 1;
  switch (item.kind) {
    case "beat":
      return beatNo(item.id) ? `${where}第 ${beatNo(item.id)} 拍(id ${item.id})` : null;
    case "choice": {
      const card = shot.choices.find((c) => c.id === item.id);
      if (!card) return null;
      const after = beatNo(card.anchorBeat);
      return `${where}选择卡${card.narration.trim() ? quoted(card.narration) : ""}(id ${card.id}${after ? `,接在第 ${after} 拍后面` : ""})`;
    }
    case "image":
    case "video": {
      const node = canvasNode(item, shot, work);
      if (!node) return null;
      const wired = item.kind === "video" ? wiredVideoBeat(item.id) : undefined;
      if (wired) return beatNo(wired) ? `${where}第 ${beatNo(wired)} 拍指定的成片` : null;
      const on = node.anchor ? beatNo(node.anchor.beat) : 0;
      const kind = work.boards[shot.id]?.nodes.find((n) => n.id === item.id)?.kind;
      const what = kind === "imageAi" ? " AI 图片节点" : kind === "video" ? "视频节点" : "图片节点";
      return `${where}画布上的${what}(id ${item.id},${on ? `用在第 ${on} 拍` : "还没接到哪一拍"})`;
    }
    default:
      return null;
  }
}

function canvasNode(item: UiCueItem, shot: Shot, work: CueWork): CanvasNode | undefined {
  const { project } = work;
  const canvas = shotCanvas(joinShotDoc(shot, work.boards[shot.id]), { shots: project.shots, storylines: project.storylines, codex: project.codex, variables: project.variables });
  return canvas.nodes.find((n) => n.ref.kind === item.kind && n.ref.id === item.id);
}
