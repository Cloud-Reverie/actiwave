/**
 * 数据结构升级时小秘书改动集的处理(ADR-087,方案「撤销与数据结构升级」)。
 *
 * 改动集里存的是按升级前的结构写的操作(带旧值),升级之后不能再拿来重放。以后改分镜、剧情图、设定条目或作品信息形状的内容迁移,
 * 在自己的步骤里调用这一步:已应用的批次标成不能撤销(卡片上写明原因),待应用的批次作废(下一轮告诉模型)。
 * 按升级 id 幂等:同一次升级再跑不会重复标记。只读试转只数不写。
 * JSON 列按文本写(::text::jsonb),和连接有没有被 drizzle 包过无关(P-131)。
 */
import type { MigrationTx, StepReport } from "./storyboard-rework";

export interface ChangesetUpgrade {
  /** 内容迁移的 id */
  id: string;
  /** 给用户看的原因:「分镜结构升级了」 */
  reason: string;
}

export async function lockAssistantChangesets(tx: MigrationTx, opts: { write: boolean }, upgrade: ChangesetUpgrade): Promise<StepReport> {
  const [applied] = await tx<{ n: number }[]>`
    select count(*)::int as n from c_assistant_changesets
    where status = 'applied' and (undo -> 'locked' ->> 'upgrade') is distinct from ${upgrade.id}`;
  const [pending] = await tx<{ n: number }[]>`select count(*)::int as n from c_assistant_changesets where status = 'pending'`;
  if (opts.write) {
    const mark = JSON.stringify({ upgrade: upgrade.id, reason: upgrade.reason });
    await tx`
      update c_assistant_changesets set undo = jsonb_set(coalesce(undo, '{}'::jsonb), '{locked}', ${mark}::text::jsonb)
      where status = 'applied' and (undo -> 'locked' ->> 'upgrade') is distinct from ${upgrade.id}`;
    await tx`
      update c_assistant_changesets set status = 'discarded', diff = jsonb_set(coalesce(diff, '{}'::jsonb), '{discarded}', ${mark}::text::jsonb)
      where status = 'pending'`;
  }
  return {
    counts: { "小秘书改动·已应用的不能再撤销": applied?.n ?? 0, "小秘书改动·待应用的作废": pending?.n ?? 0 },
    failures: [],
  };
}
