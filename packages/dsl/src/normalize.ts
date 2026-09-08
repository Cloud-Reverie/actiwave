/**
 * 旧版 doc 归一化(ADR-028):顶层单 graph(ADR-028 之前)读时包成单条默认剧情流。
 * 与 ADR-023 beat.id 补齐同款「读时归一化」哲学:存量 doc 零迁移,下次保存写回新形状。
 * 调用时机:Project.parse 之前(server 读库、编辑器拿到 doc 之前的服务端路径)。
 */

export const DEFAULT_STORYLINE_ID = "main";

export function normalizeProjectDoc(doc: unknown): unknown {
  if (doc != null && typeof doc === "object" && !Array.isArray(doc)) {
    const d = doc as Record<string, unknown>;
    if (d.graph && !("storylines" in d)) {
      const { graph, ...rest } = d;
      return { ...rest, storylines: [{ id: DEFAULT_STORYLINE_ID, title: "主线", graph }] };
    }
  }
  return doc;
}
