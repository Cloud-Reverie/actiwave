import { randomUUID } from 'node:crypto';
import type { PublicationSource } from '@actiwave/db';
import { Project, boardForCopy, validateProject, withoutSourceHash, type Shot, type ShotBoard } from '@actiwave/dsl';
import { parseShotDoc, splitShotDoc } from '@actiwave/canvas-model';
/** 装着资产 id 的字段 */
const ASSET_KEYS = new Set(['assetId', 'coverAssetId', 'titleImageAssetId', 'titleVideoAssetId', 'titleMusicAssetId']);
/** 只重映射有标识符语义的字段,不改slot/variant/变量名或不可变文件URL。 */
export function remixIdentifiers(source: PublicationSource, assetIds: Map<string,string>) {
  const ids = new Map<string,string>();
  const add = (value: string) => { if (!ids.has(value)) ids.set(value, `ref_${randomUUID().replaceAll('-', '').slice(0,20)}`); };
  const collect = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) { if (key === 'id' && typeof child === 'string') add(child); else collect(child); }
  };
  // 画布板(第 2A 期):节点 id 一起换
  source.codex.forEach(c => { add(c.slug); collect(c.doc); }); source.shots.forEach(s => { add(s.slug); collect(s.doc); collect(s.board); });
  source.storylines.forEach(l => { if (l.slug === 'main') ids.set(l.slug, 'main'); else add(l.slug); collect(l.doc); });
  // 章节 id(ADR-064):分镜的 chapter 指向它们
  collect(source.project.chapters);
  // beat:待机片段引用的本幕拍(ADR-063 C8);chapter:分镜所属章节(ADR-064);
  // node、beatEnd、refsRemoved:画布板的连线来源、上一拍末帧、移除过的自动参考(第 2A 期;归属 owner 里是 beatId)
  // entry:章节路线上本章从哪一幕开始(ADR-097;连线的 from、to 是章节)
  const keys = new Set(['entry','id','shot','from','to','goto','anchorBeat','character','storyline','entity','shotId','beatId','speaker','hintShot','related','beat','chapter','node','beatEnd','refsRemoved']);
  const rewrite = (value: unknown, field = ''): any => {
    if (typeof value === 'string') {
      if (ASSET_KEYS.has(field)) return assetIds.get(value) ?? value;
      if (keys.has(field)) return ids.get(value) ?? value;
      return value.replace(/@([A-Za-z_][A-Za-z0-9_-]*)/g, (full, id: string) => ids.has(id) ? `@${ids.get(id)}` : full);
    }
    if (Array.isArray(value)) return value.map(v => rewrite(v, field));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,v]) => [key,rewrite(v,key)]));
    return value;
  };
  return { idOf: (id: string) => ids.get(id) ?? id, rewrite };
}

export interface CheckedRemixShot { slug: string; title: string | null; shot: Shot; board: ShotBoard }

/**
 * 改编之前对源快照的检查,不碰库:资产引用都在快照的资产清单里;每镜连画布板换成新作品的 id 和资产之后读得过
 * (去掉每拍单独选的模型和分辨率、所有提示词指纹);整部作品校验通过。
 * 改编用它的结果写库;内容迁移对每个转换后的源快照也跑一遍(方案「要转的存放处」,副本试跑时读不过的必须为零)。
 */
export function checkRemixSource(
  source: PublicationSource,
  assets: Map<string, string>,
  transform = remixIdentifiers(source, assets),
): { ok: true; shots: CheckedRemixShot[]; project: any; checked: Project } | { ok: false; reason: string } {
  let unbound = false;
  const checkReferences = (value: unknown) => {
    if (unbound) return;
    if (Array.isArray(value)) value.forEach(checkReferences);
    else if (value && typeof value === 'object') for (const [key, v] of Object.entries(value)) {
      if (ASSET_KEYS.has(key) && typeof v === 'string' && /^[a-f0-9-]{36}$/i.test(v) && !assets.has(v)) { unbound = true; return; }
      checkReferences(v);
    }
  };
  checkReferences(source.project); source.codex.forEach(c => checkReferences(c.doc)); source.shots.forEach(s => { checkReferences(s.doc); checkReferences(s.board); }); source.storylines.forEach(l => { checkReferences(l.backdrop); checkReferences(l.route); });
  if (unbound) return { ok: false, reason: '源快照含未绑定资产' };
  const shots: CheckedRemixShot[] = [];
  for (const s of source.shots) {
    const parsed = parseShotDoc({ ...transform.rewrite(s.doc), board: transform.rewrite(s.board) });
    if (!parsed.success) return { ok: false, reason: `源快照里的分镜「${s.title ?? s.slug}」读不过(${parsed.path}:${parsed.message})` };
    const { shot, board } = splitShotDoc(parsed.data);
    shots.push({ slug: s.slug, title: s.title, shot: withoutSourceHash(shot), board: boardForCopy(board) });
  }
  const project = transform.rewrite(source.project);
  const result = Project.safeParse({ schemaVersion: 1, meta: { title: project.title, tags: [] }, premise: project.premise,
    style: { prompt: project.stylePrompt }, variables: project.variables, ...(project.selection ? { selection: project.selection } : {}),
    codex: source.codex.map(c => transform.rewrite(c.doc)), shots: shots.map(s => s.shot),
    storylines: source.storylines.map(l => ({ id: transform.idOf(l.slug), title: l.title, graph: transform.rewrite(l.doc), ...(l.route ? { route: transform.rewrite(l.route) } : {}) })),
    ...(project.chapters ? { chapters: project.chapters } : {}) });
  if (!result.success) return { ok: false, reason: `源快照内容读不过: ${result.error.issues[0]?.path.join('.') ?? ''} ${result.error.issues[0]?.message ?? ''}`.trim() };
  const issues = validateProject(result.data);
  if (issues.length) return { ok: false, reason: `源快照内容不完整: ${issues[0]!.message}` };
  return { ok: true, shots, project, checked: result.data };
}
