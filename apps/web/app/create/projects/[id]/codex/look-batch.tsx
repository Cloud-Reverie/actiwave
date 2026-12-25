"use client";

/**
 * 「给 N 个人物定长相」(ADR-098):还没有定妆照的人物列出来,勾上谁就出谁的,开始前说清楚一共约多少点。
 * 出好的第一张自动用上。出图模型和从哪里扣点收在「更多设置」里。
 */
import { useMemo, useState } from "react";
import type { CodexEntityInfo } from "@actiwave/api";
import { useCreatorCodexEstimate, useCreatorCredits, useCreatorImageModels } from "@actiwave/api/react";
import { ANCHOR_SLOT, ENTITY_FACT_FIELDS } from "@actiwave/dsl";
import { IconChevronDown } from "@/components/icons";
import { Loading } from "@/components/loading";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { resetDay } from "@/lib/media-wall";
import { points } from "@/lib/usage-format";
import type { CodexDesk } from "./use-codex-desk";

export const looksTitle = (people: readonly CodexEntityInfo[]) => (people.length === 1 ? `给${people[0]!.name}定长相` : `给 ${people.length} 个人物定长相`);

/** 出图会照着哪些字画:外观描述,没写就用身份年龄,再没有就提醒一句 */
function lookText(e: CodexEntityInfo): string {
  const facts = ENTITY_FACT_FIELDS[e.type].filter((f) => f.visual).map((f) => e.text?.[f.key]?.trim()).filter(Boolean);
  return e.visualPrompt.trim() || facts.join("，") || e.profile.trim() || "还没写外观，AI 会自己想一个样子";
}

export function LookBatch({ desk, people, onClose }: { desk: CodexDesk; people: readonly CodexEntityInfo[]; onClose: () => void }) {
  // 开着的时候名单不变:有人的图正好出好了也不会从眼前消失
  const [list] = useState(people);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(list.map((p) => p.slug)));
  const [more, setMore] = useState(false);
  const [modelKey, setModel] = useState<string>();
  const [poolTypeId, setPool] = useState<string>();
  const options = useMemo(() => ({ ...(modelKey ? { modelKey } : {}), ...(poolTypeId ? { poolTypeId } : {}) }), [modelKey, poolTypeId]);
  const itemsOf = (people: readonly CodexEntityInfo[]) => people.map((p) => ({ entity: p.slug, slot: ANCHOR_SLOT }));
  const all = useCreatorCodexEstimate(desk.projectId, itemsOf(list), options);
  const chosen = list.filter((p) => picked.has(p.slug));
  const sum = useCreatorCodexEstimate(desk.projectId, itemsOf(chosen), options);
  const credits = useCreatorCredits().data;
  const models = (useCreatorImageModels("character").data?.items ?? []).filter((m) => !m.offline);

  const data = chosen.length > 0 ? sum.data : undefined;
  const going = data?.items.filter((i) => !i.problem) ?? [];
  const amount = going.reduce((n, i) => n + i.amount, 0);
  const each = going[0]?.amount;
  const free = going.length > 0 && going.every((i) => i.local);
  const have = credits?.generateMpt;
  const short = data !== undefined && data.shortMpt > 0;
  const day = resetDay(credits?.nextResetAt);
  const busy = desk.generating || sum.isPlaceholderData;

  const start = async () => {
    const ok = await desk.generate(itemsOf(chosen), options);
    if (!ok) return;
    onClose();
    desk.say({ text: `开始给 ${going.length} 个人物定长相了。每人先出好的那张会自动用上，不满意再点开换。` });
  };

  return (
    <Modal title={looksTitle(list)} onClose={onClose} width={600}>
      <div className="batch-confirm">
        <p>{list.length === 1 ? "出两张半身像，照外观描述画。" : "每个人出两张半身像，照各自的外观描述画。"}出好先用第一张，不满意再点开换。</p>
        <ul className="look-list">
          {list.map((p) => {
            const row = all.data?.items.find((i) => i.entity === p.slug);
            return (
              <li key={p.slug}>
                <label>
                  <input
                    type="checkbox"
                    checked={picked.has(p.slug)}
                    disabled={Boolean(row?.problem)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(p.slug);
                      else next.delete(p.slug);
                      setPicked(next);
                    }}
                  />
                  <b>{p.name}</b>
                  <span title={lookText(p)}>{row?.problem ?? lookText(p)}</span>
                  <small>{!row || row.problem ? "" : row.local ? "不花点数" : `约 ${points(row.estimateMpt)}`}</small>
                </label>
              </li>
            );
          })}
        </ul>
        {all.error ? (
          <p className="form-error" role="alert">
            {all.error.message}
          </p>
        ) : !all.data ? (
          <Loading />
        ) : going.length > 0 ? (
          <div className="batch-cost">
            <span>{going.every((i) => i.amount === each) ? `${going.length} 个人物，每人 ${each} 张` : `${going.length} 个人物，共 ${amount} 张`}</span>
            <span>
              <b>{free ? "不花点数" : `约 ${points(data!.totalMpt)}`}</b>
              {free ? <small>在你自己的电脑上出</small> : have !== undefined && !short && <small>做完还剩约 {points(Math.max(0, have - data!.totalMpt))}</small>}
            </span>
          </div>
        ) : (
          <p className="dim">勾上要定长相的人物。</p>
        )}
        {short && (
          <p className="form-error" role="alert">
            点数还差约 {points(data.shortMpt)}。少勾几个人，或者{day ? `${day}发了点数` : "等发了点数"}再来。
          </p>
        )}
        {data?.local && !data.local.online && <p className="dim">你的电脑「{data.local.device ?? "未命名"}」现在离线，图会等它上线再出。</p>}
        {more && (
          <div className="batch-more">
            {models.length > 1 && (
              <label>
                <span>出图模型</span>
                <Select<string>
                  size="sm"
                  ariaLabel="出图模型"
                  value={modelKey ?? "each"}
                  onChange={(v) => setModel(v === "each" ? undefined : v)}
                  options={[{ value: "each", label: "按各人自己的设置" }, ...models.map((m) => ({ value: m.key, label: `这一批都用 ${m.label} · ${m.local ? "不花点数" : `每张 ${points(m.perImageMpt)}`}` }))]}
                />
              </label>
            )}
            <label>
              <span>从哪里扣点</span>
              <Select<string>
                size="sm"
                ariaLabel="从哪里扣点"
                value={poolTypeId ?? "auto"}
                onChange={(v) => setPool(v === "auto" ? undefined : v)}
                options={[{ value: "auto", label: "自动选，一个额度池不够就用下一个" }, ...(all.data?.options ?? []).map((o) => ({ value: o.id, label: `只用「${o.name}」· 有 ${points(o.balanceMpt)}` }))]}
              />
            </label>
          </div>
        )}
        {desk.notice?.error && (
          <p className="form-error" role="alert">
            {desk.notice.text}
          </p>
        )}
        <div className="batch-foot">
          <button type="button" className="batch-link" aria-expanded={more} onClick={() => setMore((v) => !v)}>
            更多设置 <IconChevronDown size={14} style={more ? { transform: "rotate(180deg)" } : undefined} />
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || short || going.length === 0} onClick={() => void start()}>
            {desk.generating ? "正在提交…" : "开始出图"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
