/**
 * ADR-018 之前的旧版分镜(拍是带 kind 的判别联合)→ 拍平的分镜表行。
 * 以前是读取时的兜底重建(读不过校验就当旧版剧本重建,别的读不过的内容会被重建成空拍),
 * 前置步骤把它收进一次性内容迁移:只在内容迁移里、只对认得出的旧结构使用,其余读不过的内容让迁移失败,不改数据。
 *
 * 规则(与原来的懒迁移相同):shot → 行;line/narration 并入前一行的对白(说话人 = 实体名/旁白);sfx 并入前一行;
 * choice 丢弃(选项效果互斥,并进进场效果会全部生效,语义错);bgm → Shot.bgm;bg/sprite/wait 丢弃;
 * scene/characters 转成第一行描述前的 @ 引用。拍 id 和台词 id 由调用方随后用 withContentIds 补。
 */

/** 认得出的旧结构:beats 是数组,至少一拍带 kind 字段 */
export function isLegacyShot(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const beats = (raw as { beats?: unknown }).beats;
  return Array.isArray(beats) && beats.some((b) => b && typeof b === "object" && typeof (b as { kind?: unknown }).kind === "string");
}

interface Row {
  durationMs: number;
  description: string;
  shotSize: "中景";
  cameraMove: "固定";
  lighting: string;
  dialogue: Array<{ speaker: string; text: string }>;
  sfx: string;
}

/** 转成新形状的原始对象(还没补 id、还没校验) */
export function convertLegacyShot(raw: unknown, nameOf: ReadonlyMap<string, string>): Record<string, unknown> {
  const legacy = raw as {
    id: string; title?: string; intent?: string; scene?: string; characters?: string[];
    effects?: unknown[]; beats?: Array<Record<string, unknown>>;
  };
  const emptyRow = (): Row => ({ durationMs: 2000, description: "", shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "" });
  const rows: Row[] = [];
  let bgm: { prompt?: string } | undefined;
  const last = () => rows[rows.length - 1] ?? (rows.push(emptyRow()), rows[0]!);
  for (const b of legacy.beats ?? []) {
    switch (b.kind) {
      case "shot":
        rows.push({ ...emptyRow(), description: String(b.prompt ?? ""), durationMs: Number(b.durationMs) > 0 ? Number(b.durationMs) : 2000 });
        break;
      case "line": {
        const who = String(b.character ?? "");
        last().dialogue.push({ speaker: nameOf.get(who) ?? who, text: String(b.text ?? "") });
        break;
      }
      case "narration":
        last().dialogue.push({ speaker: "旁白", text: String(b.text ?? "") });
        break;
      case "sfx": {
        const row = last();
        const prompt = String(b.prompt ?? "").trim();
        row.sfx = row.sfx ? `${row.sfx};${prompt}` : prompt;
        break;
      }
      case "bgm":
        bgm = typeof b.prompt === "string" ? { prompt: b.prompt } : {};
        break;
      default:
        break;
    }
  }
  if (rows.length === 0) rows.push(emptyRow());
  const sceneRefs = [legacy.scene, ...(legacy.characters ?? [])]
    .filter((x): x is string => Boolean(x))
    .map((x) => `@${nameOf.get(x) ?? x}`)
    .join(" ");
  if (sceneRefs) {
    const head = rows[0]!;
    head.description = head.description ? `${sceneRefs} ${head.description}` : sceneRefs;
  }
  return {
    id: legacy.id,
    ...(legacy.title !== undefined ? { title: legacy.title } : {}),
    intent: legacy.intent ?? "",
    beats: rows,
    effects: legacy.effects ?? [],
    ...(bgm ? { bgm } : {}),
  };
}
