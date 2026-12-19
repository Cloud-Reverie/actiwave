"use client";

/**
 * 管理端 · 技能(ADR-083):平台的每项 AI 功能对应一个技能。技能清单由代码定义,按类别分组;
 * 每个技能在详情页配置模型顺序、默认模型、创作者能否自选、参数和提示词。列表只展示默认模型。
 * 「所在的额度池」和「单次平均」(最近 7 天的实际扣点均值)来自第四期(ADR-085),额度池在「套餐与额度池」页配置。
 */
import { SKILL_CATEGORIES, SKILL_CATEGORY_LABEL, skillLabel, type AiSkillInfo, type SkillCategory } from "@actiwave/api";
import { useAdminAiSkills } from "@actiwave/api/react";
import { ListShell } from "@/components/list-view";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { SkillAvgCell, SkillPoolsCell } from "./pools";

type Filter = "all" | SkillCategory;

/** 列表里「创作者自选」一格 */
function CreatorChoiceCell({ skill }: { skill: AiSkillInfo }) {
  if (!skill.creatorPick) return <span className="row-sub">不提供选择</span>;
  if (skill.pickWith) return <span className="row-sub">与「{skillLabel(skill.pickWith)}」一致</span>;
  return skill.creatorChoice ? <span className="ai-status ok">允许</span> : <span className="ai-status off">不允许</span>;
}

function DefaultModelCell({ skill }: { skill: AiSkillInfo }) {
  const model = skill.models.find((m) => m.key === skill.defaultModel);
  if (!model) return <span className="ai-status warn">未配置模型</span>;
  const others = skill.models.length - 1;
  return (
    <span className="ai-cell-two">
      <span>
        {model.name}
        {!model.usable && <span className="ai-status warn ai-inline">渠道暂不可用</span>}
      </span>
      <span className="row-sub">
        {model.channelName}
        {others > 0 ? ` · 另有 ${others} 个备选模型` : ""}
      </span>
    </span>
  );
}

export default function AdminSkillsPage() {
  const skills = useAdminAiSkills();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const items = skills.data?.items;
  const groups = useMemo(
    () =>
      SKILL_CATEGORIES.filter((c) => filter === "all" || filter === c)
        .map((category) => ({ category, rows: (items ?? []).filter((s) => s.category === category) }))
        .filter((g) => g.rows.length),
    [items, filter],
  );

  return (
    <ListShell
      title="技能"
      toolbar={
        <div className="ai-seg" role="group" aria-label="按类别筛选">
          {(["all", ...SKILL_CATEGORIES] as const).map((c) => (
            <button key={c} type="button" aria-pressed={filter === c} onClick={() => setFilter(c)}>
              {c === "all" ? "全部" : SKILL_CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
      }
      banner={
        <p className="admin-page-hint">
          平台的每项 AI 功能对应一个技能。技能清单由代码定义；所用模型、模型顺序和提示词在此配置。所在的额度池在「套餐与额度池 · 额度池」页配置，此处仅展示。
        </p>
      }
      error={skills.error instanceof Error ? skills.error.message : null}
      loading={skills.isLoading}
      isEmpty={!groups.length}
      emptyText="没有技能"
      pager={null}
      below={
        groups.length ? (
          <p className="admin-page-hint ai-note">
            每个技能优先使用默认模型，不可用时按模型顺序依次切换（完整顺序见技能详情）。受理时依次检查：模型未下线、渠道已启用且未冷却、所选额度池允许、余额足够本次预估；调用时若渠道明确未受理请求（无法连接、429、5xx），同样切换，并按实际模型重新计价。图片、视频、配音只切换到支持本次参数的模型。创作者指定的模型不切换。所有技能均可使用常驻补偿池（排在最后）。「单次平均」取最近 7 天的实际均值。
          </p>
        ) : null
      }
    >
      {groups.map((g) => (
        <section key={g.category} className="ai-group">
          <h2>
            {SKILL_CATEGORY_LABEL[g.category]} <span className="row-sub">{g.rows.length} 个</span>
          </h2>
          <table className="admin-table ai-skill-table">
            <thead>
              <tr>
                <th>技能</th>
                <th>默认模型</th>
                <th>创作者自选</th>
                <th>所在的额度池</th>
                <th>单次平均</th>
              </tr>
            </thead>
            <tbody>
              {g.rows.map((s) => (
                <tr key={s.key} className="row-clickable" onClick={() => router.push(`/admin/llm/skills/${encodeURIComponent(s.key)}`)}>
                  <td>
                    <span className="ai-cell-two">
                      <Link href={`/admin/llm/skills/${encodeURIComponent(s.key)}`} onClick={(e) => e.stopPropagation()}>
                        <b>{s.label}</b>
                      </Link>
                      <span className="row-sub mono">{s.key}</span>
                      {s.pending && <span className="row-sub">{s.pending}</span>}
                    </span>
                  </td>
                  <td>
                    <DefaultModelCell skill={s} />
                  </td>
                  <td>
                    <CreatorChoiceCell skill={s} />
                  </td>
                  <td>
                    <SkillPoolsCell skill={s} />
                  </td>
                  <td>
                    <SkillAvgCell skill={s} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </ListShell>
  );
}
