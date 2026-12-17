import { randomUUID } from 'node:crypto';
import type { PublicationSource } from '@actiwave/db';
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
  const keys = new Set(['id','shot','from','to','goto','anchorBeat','character','storyline','entity','shotId','beatId','speaker','hintShot','related','beat','chapter','node','beatEnd','refsRemoved']);
  const rewrite = (value: unknown, field = ''): any => {
    if (typeof value === 'string') {
      if (field === 'assetId' || field === 'coverAssetId' || field === 'titleImageAssetId') return assetIds.get(value) ?? value;
      if (keys.has(field)) return ids.get(value) ?? value;
      return value.replace(/@([A-Za-z_][A-Za-z0-9_-]*)/g, (full, id: string) => ids.has(id) ? `@${ids.get(id)}` : full);
    }
    if (Array.isArray(value)) return value.map(v => rewrite(v, field));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,v]) => [key,rewrite(v,key)]));
    return value;
  };
  return { idOf: (id: string) => ids.get(id) ?? id, rewrite };
}
