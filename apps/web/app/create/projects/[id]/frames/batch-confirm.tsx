"use client";

/**
 * 出首帧、做视频之前的确认(ADR-094,口径同 ADR-085、ADR-092):
 * - 平常只说三件事:几拍、约要多少点、做完还剩多少。出首帧时列出这几拍里的人物,谁还没有定妆照就先劝他去定长相。
 * - 有几拍要创作者拿主意(首尾帧和参考图二选一、接了用不上的图、一张图都没带)才多出一问;额度池、出图模型、
 *   这次不做的拍收在「更多设置」里。
 * - 点数不够一次做完时给两条路:按剧情顺序先做前几拍;做视频时还可以整批换成一个够用的省点模型。
 */
import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import type { BoardBatchAnswers, BoardBatchInput, BoardBatchResult, BoardBatchSummaryItem, FrameWallItem, ImageModelOption, WorkProgress } from "@actiwave/api";
import { useBatchEstimate, useCreatorBoardBatch, useCreatorCredits, useCreatorImageModels } from "@actiwave/api/react";
import { IconArrowRight, IconChevronDown } from "@/components/icons";
import { Loading } from "@/components/loading";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { TermHint } from "@/components/term-hint";
import { affordableLead, beatKey, resetDay } from "@/lib/media-wall";
import { points } from "@/lib/usage-format";

export type BatchKind = "frame" | "video";
type Summary = Extract<BoardBatchResult, { status: "summary" }>;
type Person = WorkProgress["characters"][number];

export function BatchConfirm({
  projectId,
  kind,
  title,
  targets,
  people,
  nudgeLooks,
  onPickOwn,
  onClose,
  onStarted,
}: {
  projectId: string;
  kind: BatchKind;
  title: string;
  targets: FrameWallItem[];
  people: readonly Person[];
  /** 有人物没定妆照时要不要劝先定长相(创作者选过「先跳过」就不再劝) */
  nudgeLooks: boolean;
  /** 自己挑要做的拍;只做一拍时不给 */
  onPickOwn?: () => void;
  onClose: () => void;
  onStarted: (message: string) => void;
}) {
  const [poolTypeId, setPool] = useState<string>();
  const [frameModel, setFrameModel] = useState<string>();
  const refs = useMemo(() => targets.map(({ shotId, beatId }) => ({ shotId, beatId })), [targets]);
  const estimate = useBatchEstimate(projectId, kind, refs, { ...(poolTypeId ? { poolTypeId } : {}), ...(frameModel ? { frameModel } : {}) });
  const batch = useCreatorBoardBatch(projectId);
  // 同一个框里重复点「开始」只受理一次
  const key = useRef(crypto.randomUUID());

  const submit = async (input: Pick<BoardBatchInput, "answers" | "videoModel">, items: Array<{ shotId: string; beatId: string }>) => {
    try {
      const res = await batch.mutateAsync({
        idempotencyKey: key.current,
        kind,
        items: items.map(({ shotId, beatId }) => ({ shotId, beatId })),
        ...input,
        ...(poolTypeId ? { poolTypeId } : {}),
        ...(frameModel ? { frameModel } : {}),
      });
      // 内容刚变过,多出了要选的一类:按新的汇总再问一次
      if (res.status === "summary") return void estimate.refetch();
      if (res.replayed) return onStarted("这一批刚才已经开始做了，没有重复扣点。");
      const head = kind === "frame" ? `开始出图了：${res.beats} 拍，共 ${res.assetIds.length} 张。先出好的那张会自动用上，不满意再换。` : `开始做 ${res.beats} 拍的视频了，做好会直接用上，不用等在这里。`;
      onStarted([res.beats > 0 ? head : "这几拍这次都没有做。", res.skipped.length > 0 ? `${res.skipped.length} 拍跳过了。` : "", ...res.notices].filter(Boolean).join(" "));
    } catch {
      /* 错误信息由 batch.error 显示,框留着,可以改了再试 */
    }
  };

  const data = estimate.data;
  const short = data ? isShort(data) : false;
  return (
    <Modal title={short ? "点数不够一次做完" : title} onClose={onClose} width={600}>
      {!data ? (
        <div className="batch-confirm">
          {estimate.error ? (
            <>
              <p className="form-error" role="alert">
                {estimate.error.message}
              </p>
              <div className="batch-foot">
                <button type="button" className="btn btn-secondary" onClick={onClose}>
                  取消
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void estimate.refetch()}>
                  再试一次
                </button>
              </div>
            </>
          ) : (
            <Loading />
          )}
        </div>
      ) : (
        <Confirm
          projectId={projectId}
          kind={kind}
          data={data}
          targets={targets}
          people={people}
          nudgeLooks={nudgeLooks}
          poolTypeId={poolTypeId}
          onPool={setPool}
          frameModel={frameModel}
          onFrameModel={setFrameModel}
          busy={batch.isPending || estimate.isPlaceholderData}
          error={batch.error?.message ?? null}
          onPickOwn={onPickOwn}
          onClose={onClose}
          onStart={(input, items) => void submit(input, items)}
        />
      )}
    </Modal>
  );
}

const unaffordable = (x: BoardBatchSummaryItem) => x.estimateMpt !== null && !x.pool && !x.local;
const isShort = (s: Summary) => s.items.some((x) => x.category === "go" && unaffordable(x));

function Confirm({
  projectId,
  kind,
  data,
  targets,
  people,
  nudgeLooks,
  poolTypeId,
  onPool,
  frameModel,
  onFrameModel,
  busy,
  error,
  onPickOwn,
  onClose,
  onStart,
}: {
  projectId: string;
  kind: BatchKind;
  data: Summary;
  targets: FrameWallItem[];
  people: readonly Person[];
  nudgeLooks: boolean;
  poolTypeId: string | undefined;
  onPool: (id: string | undefined) => void;
  frameModel: string | undefined;
  onFrameModel: (key: string | undefined) => void;
  busy: boolean;
  error: string | null;
  onPickOwn?: () => void;
  onClose: () => void;
  onStart: (input: Pick<BoardBatchInput, "answers" | "videoModel">, items: BoardBatchSummaryItem[]) => void;
}) {
  const credits = useCreatorCredits().data;
  const [noImage, setNoImage] = useState<"skip" | "go">("skip");
  const [unusable, setUnusable] = useState<"skip" | "drop">("skip");
  const [prefer, setPrefer] = useState<"frames" | "refs">();
  const [way, setWay] = useState<"lead" | "cheaper">();
  const [more, setMore] = useState(false);

  const of = (c: BoardBatchSummaryItem["category"]) => data.items.filter((x) => x.category === c);
  const ask = { noImage: of("noImage"), unusable: of("unusable"), prefer: of("prefer") };
  const out = [...of("blocked"), ...of("skip")];
  // 按这一批的顺序(剧情顺序)排,「先做前几拍」才对得上
  const going = data.items.filter(
    (x) => x.category === "go" || (x.category === "noImage" && noImage === "go") || (x.category === "unusable" && unusable === "drop") || (x.category === "prefer" && prefer !== undefined),
  );
  const cost = (xs: readonly BoardBatchSummaryItem[]) => xs.reduce((s, x) => s + (x.estimateMpt ?? 0), 0);
  const total = cost(going);
  const unpriced = going.filter((x) => x.estimateMpt === null).length;
  const local = going.filter((x) => x.local);
  const have = credits?.generateMpt;
  const answers: BoardBatchAnswers = { noImage, unusable, ...(prefer ? { prefer } : {}) };
  const undecided = ask.prefer.length > 0 && !prefer;
  const verb = kind === "frame" ? "出" : "做";

  // ---------- 点数不够:先做前几拍,或者整批换省点的模型 ----------
  const short = going.some(unaffordable);
  const lead = short ? affordableLead(going) : [];
  const cheaper = short ? (data.cheaper ?? null) : null;
  const chosen = way ?? (lead.length > 0 ? "lead" : cheaper ? "cheaper" : undefined);
  const day = resetDay(credits?.nextResetAt);
  const models = [...new Set(going.map((x) => x.model).filter(Boolean))];
  const model = models.length === 1 ? models[0]! : null;

  // ---------- 出场的人物 ----------
  const cast = useMemo(() => {
    const inBatch = new Set(targets.flatMap((t) => t.characters));
    return kind === "frame" ? people.filter((p) => inBatch.has(p.slug)) : [];
  }, [targets, people, kind]);
  const faceless = cast.filter((p) => !p.ready);
  const nudge = nudgeLooks && faceless.length > 0 && !short;

  const amount = going.reduce((s, x) => s + x.amount, 0);
  const each = going[0]?.amount;
  const size =
    kind === "video"
      ? `${going.length} 拍，共 ${amount} 秒${model ? ` · ${model}` : ""}`
      : going.length > 0 && going.every((x) => x.amount === each)
        ? `${going.length} 拍，每拍出 ${each} 张`
        : `${going.length} 拍，共 ${amount} 张`;

  return (
    <div className="batch-confirm">
      {cast.length > 0 && !short && (
        <>
          <p>
            {targets.length === 1 ? "这一拍里会出现" : `这 ${targets.length} 拍里会出现`} {cast.length} 个人物。出图时会照着
            <TermHint word="定妆照" />
            画。
          </p>
          <ul className="batch-cast">
            {cast.map((p) => (
              <li key={p.slug} className={p.ready ? undefined : "missing"}>
                {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
                {p.imageUrl ? <img src={p.imageUrl} alt="" /> : <i aria-hidden>{p.name.slice(0, 1)}</i>}
                <span>
                  <b>{p.name}</b>
                  <small>{p.ready ? "有定妆照" : "没有定妆照"}</small>
                </span>
              </li>
            ))}
          </ul>
          {faceless.length > 0 && (
            <p className="dim">现在直接出图也可以，但{faceless.map((p) => p.name).join("、")}在各拍里可能长得不一样，之后要重出就得再花点数。</p>
          )}
        </>
      )}

      {ask.prefer.length > 0 && (
        <Question text={`有 ${ask.prefer.length} 拍首尾帧和参考图都接了，模型一次只能用一边。`} items={ask.prefer} hint="选的会记在这几拍上，以后单独重做也按它。">
          <Choice name="prefer" value={prefer} onChange={setPrefer} options={[["frames", "都用首尾帧"], ["refs", "都用参考图"]]} />
        </Question>
      )}
      {ask.unusable.length > 0 && (
        <Question text={`有 ${ask.unusable.length} 拍接了这个模型用不上的图。`} items={ask.unusable}>
          <Choice name="unusable" value={unusable} onChange={setUnusable} options={[["skip", "这几拍先不做"], ["drop", "不带那张图，照样做"]]} />
        </Question>
      )}
      {ask.noImage.length > 0 && (
        <Question text={`有 ${ask.noImage.length} 拍一张图都没带，人物和场景可能和别的拍对不上。`} items={ask.noImage}>
          <Choice name="noImage" value={noImage} onChange={setNoImage} options={[["skip", "这几拍先不做"], ["go", "只按文字做"]]} />
        </Question>
      )}

      {short ? (
        <>
          <p>
            {going.length} 拍{model ? `都用 ${model}，` : ""}约要 {points(total)}
            {have !== undefined ? `，现在有 ${points(have)}` : ""}。{chosen ? "可以这样做：" : `${day ? `${day}发了点数再来${verb}` : `等发了点数再来${verb}`}，或者少选几拍。`}
          </p>
          {chosen && (
            <div className="batch-ways" role="radiogroup" aria-label="点数不够时的做法">
              {lead.length > 0 && (
                <Way
                  on={chosen === "lead"}
                  onPick={() => setWay("lead")}
                  title={`先${verb}前 ${lead.length} 拍`}
                  text={`按剧情顺序从开头${verb}起。剩下的 ${going.length - lead.length} 拍${kind === "video" ? "试玩时先显示首帧，" : ""}${day ? `${day}发了点数` : "等发了点数"}再接着${verb}。`}
                  cost={cost(lead)}
                  note={model ?? undefined}
                />
              )}
              {cheaper && (
                <Way
                  on={chosen === "cheaper"}
                  onPick={() => setWay("cheaper")}
                  title={`${going.length} 拍都做，换省点的模型`}
                  text="一次全部做完。换模型只影响这一批，以后还能单独重做某一拍。"
                  cost={cheaper.totalMpt}
                  note={cheaper.label}
                />
              )}
            </div>
          )}
        </>
      ) : (
        going.length > 0 && (
          <div className="batch-cost">
            <span>{size}</span>
            <span>
              <b>{local.length === going.length ? "不花点数" : `约 ${points(total)}`}</b>
              {local.length === going.length ? <small>在你自己的电脑上出</small> : have !== undefined && <small>做完还剩约 {points(Math.max(0, have - total))}</small>}
            </span>
          </div>
        )
      )}
      {going.length === 0 && !undecided && <p className="dim">这几拍这次都做不了，原因写在下面。</p>}
      {unpriced > 0 && <p className="dim">有 {unpriced} 拍算不出点数，没算进去，做完按实际用量结算。</p>}
      {local.length > 0 && data.local?.online === false && (
        <p className="dim">你的电脑「{data.local.device ?? "未命名"}」现在离线：有 {local.length} 拍会等它上线再出，等不到会提醒你，不会自动改用平台模型。</p>
      )}
      {out.length > 0 && <Leftout items={out} />}

      {onPickOwn && kind === "video" && (
        <button type="button" className="batch-link" onClick={onPickOwn}>
          我自己挑要做的拍 <IconArrowRight size={14} />
        </button>
      )}
      {more && <MoreSettings kind={kind} data={data} going={going} poolTypeId={poolTypeId} onPool={onPool} frameModel={frameModel} onFrameModel={onFrameModel} busy={busy} />}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="batch-foot">
        <button type="button" className="batch-link" aria-expanded={more} onClick={() => setMore((v) => !v)}>
          更多设置 <IconChevronDown size={14} style={more ? { transform: "rotate(180deg)" } : undefined} />
        </button>
        {short ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              {chosen ? "取消" : "知道了"}
            </button>
            {chosen && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || undecided}
                onClick={() =>
                  chosen === "lead"
                    ? onStart({ answers }, data.items.filter((x) => lead.some((l) => beatKey(l) === beatKey(x))))
                    : onStart({ answers, videoModel: { key: cheaper!.key, ...(cheaper!.resolution ? { resolution: cheaper!.resolution } : {}) } }, going)
                }
              >
                {`开始${verb} ${chosen === "lead" ? lead.length : going.length} 拍`}
              </button>
            )}
          </>
        ) : (
          <>
            {!nudge && (
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                取消
              </button>
            )}
            <button
              type="button"
              className={nudge ? "btn btn-secondary" : "btn btn-primary"}
              disabled={busy || undecided || going.length === 0}
              title={undecided ? "先选用首尾帧还是参考图" : undefined}
              onClick={() => onStart({ answers }, data.items)}
            >
              {nudge ? "仍然直接出图" : `开始${verb} ${going.length} 拍`}
            </button>
            {nudge && (
              <Link className="btn btn-primary" href={`/create/projects/${projectId}/codex?type=character&entity=${encodeURIComponent(faceless[0]!.slug)}`}>
                {faceless.length === 1 ? `先给${faceless[0]!.name}定长相` : `先给 ${faceless.length} 个人物定长相`}
              </Link>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Way({ on, onPick, title, text, cost, note }: { on: boolean; onPick: () => void; title: string; text: string; cost: number; note?: string }) {
  return (
    <label className={on ? "on" : undefined}>
      <input type="radio" name="batch-way" checked={on} onChange={onPick} />
      <span>
        <b>{title}</b>
        <small>{text}</small>
      </span>
      <span>
        <b>约 {points(cost)}</b>
        {note && <small>{note}</small>}
      </span>
    </label>
  );
}

function Question({ text, items, hint, children }: { text: string; items: BoardBatchSummaryItem[]; hint?: string; children: ReactNode }) {
  return (
    <section className="batch-ask">
      <p>{text}</p>
      {children}
      <Beats items={items} />
      {hint && <small>{hint}</small>}
    </section>
  );
}

function Choice<T extends string>({ name, value, onChange, options }: { name: string; value: T | undefined; onChange: (v: T) => void; options: Array<[T, string]> }) {
  return (
    <div role="radiogroup">
      {options.map(([v, label]) => (
        <label key={v}>
          <input type="radio" name={`batch-${name}`} checked={value === v} onChange={() => onChange(v)} />
          {label}
        </label>
      ))}
    </div>
  );
}

const Beats = ({ items }: { items: BoardBatchSummaryItem[] }) => (
  <ul>
    {items.map((x) => (
      <li key={beatKey(x)}>
        {x.label}
        {x.message ? `：${x.message}` : ""}
      </li>
    ))}
  </ul>
);

function Leftout({ items }: { items: BoardBatchSummaryItem[] }) {
  return (
    <details className="batch-ask">
      <summary>有 {items.length} 拍这次不做，看看原因</summary>
      <Beats items={items} />
    </details>
  );
}

/** 出图模型、从哪个额度池扣;平常用默认的就行 */
function MoreSettings({
  kind,
  data,
  going,
  poolTypeId,
  onPool,
  frameModel,
  onFrameModel,
  busy,
}: {
  kind: BatchKind;
  data: Summary;
  going: BoardBatchSummaryItem[];
  poolTypeId: string | undefined;
  onPool: (id: string | undefined) => void;
  frameModel: string | undefined;
  onFrameModel: (key: string | undefined) => void;
  busy: boolean;
}) {
  const models = (useCreatorImageModels().data?.items ?? []).filter((m: ImageModelOption) => !m.offline);
  const local = going.filter((x) => x.local).length;
  // 每个额度池这次扣多少、扣完剩多少(服务端逐拍挑好的)
  const byPool = new Map<string, { name: string; beats: number; mpt: number; left: number | null }>();
  for (const x of going) {
    if (x.estimateMpt === null || x.local || !x.pool) continue;
    const balance = data.options.find((o) => o.id === x.pool!.id)?.balanceMpt ?? data.pools.find((p) => p.id === x.pool!.id)?.balanceMpt ?? null;
    const g = byPool.get(x.pool.id) ?? { name: x.pool.name, beats: 0, mpt: 0, left: balance };
    byPool.set(x.pool.id, { ...g, beats: g.beats + 1, mpt: g.mpt + x.estimateMpt, left: g.left === null ? null : g.left - x.estimateMpt });
  }
  const list = going.reduce((s, x) => s + (x.estimateListMpt ?? 0), 0);
  const charge = going.reduce((s, x) => s + (x.estimateMpt ?? 0), 0);
  return (
    <div className="batch-more">
      {kind === "frame" && models.length > 1 && (
        <label>
          <span>出图模型</span>
          <Select<string>
            size="sm"
            ariaLabel="出图模型"
            value={frameModel && models.some((m) => m.key === frameModel) ? frameModel : "each"}
            disabled={busy}
            onChange={(v) => onFrameModel(v === "each" ? undefined : v)}
            options={[
              { value: "each", label: !frameModel && local > 0 ? `按各拍的设置（${local} 拍用我的 Codex）` : "按各拍的设置" },
              ...models.map((m) => ({ value: m.key, label: `这一批都用 ${m.label} · ${m.local ? "不花点数" : `每张 ${points(m.perImageMpt)}`}` })),
            ]}
          />
        </label>
      )}
      {data.options.length > 0 && (
        <label>
          <span>从哪里扣点</span>
          <Select<string>
            size="sm"
            ariaLabel="从哪里扣点"
            value={poolTypeId ?? "auto"}
            disabled={busy}
            onChange={(v) => onPool(v === "auto" ? undefined : v)}
            options={[{ value: "auto", label: "自动选，一个额度池不够就用下一个" }, ...data.options.map((o) => ({ value: o.id, label: `只用「${o.name}」· 有 ${points(o.balanceMpt)}` }))]}
          />
        </label>
      )}
      {byPool.size > 0 && (
        <ul>
          {[...byPool.values()].map((g) => (
            <li key={g.name}>
              「{g.name}」扣 {points(g.mpt)}（{g.beats} 拍）{g.left !== null ? `，扣完剩 ${points(Math.max(0, g.left))}` : ""}
            </li>
          ))}
          {list > charge && <li>标价 {points(list)}，已经算上折扣。</li>}
          <li>
            开始时先按估算占住点数，做完按实际用量结算。
            <Link href="/wiki/model-costs" target="_blank">
              点数怎么算
            </Link>
          </li>
        </ul>
      )}
    </div>
  );
}
