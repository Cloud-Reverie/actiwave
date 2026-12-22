"use client";

/**
 * 手机竖屏的分镜页:一条竖着的线,入口 → 每一拍 → 选择 → 出口(方案第 6 期,设计稿 R5T_list)。
 * 每张卡写着下一步:接首帧、挑首帧、生成视频、重新配音;下面是本镜用到的设定和还没接上的草稿。
 * 排序时换成窄卡片,按住把手拖(或把焦点放在把手上按 ↑ ↓)。
 */
import { useEffect, useRef, useState } from "react";
import { formatNodeRef, sameNode, videoNodeAsset, type NodeRef } from "@actiwave/canvas-model";
import type { Beat, ChoiceCard } from "@actiwave/dsl";
import { langName } from "@/lib/localization";
import { staleVoices } from "../beat-media";
import { entityThumbUrl } from "../board-images";
import { variableLabel } from "../connections";
import { secs } from "../editor-beat";
import { useEditorEnv } from "../editor-kit";
import { AddSheet, AssignSheet, LangSheet, MoreSheet, PortSheet, RestoreSheet, type PortTarget } from "./phone-sheets";
import { usePhone } from "./phone-api";
import { Chip, IconButton, PageBody, Row, Thumb, TopBar, withMentions } from "./phone-kit";
import { STAGE_CHIP, beatStage, dropIndex, srcsOf } from "./phone-model";

type ListSheet = { kind: "more" } | { kind: "add" } | { kind: "restore" } | { kind: "lang" } | { kind: "port"; target: PortTarget } | { kind: "assign"; ref: NodeRef };

export function PhoneList() {
  const phone = usePhone();
  const env = useEditorEnv();
  const { shot, canvas } = phone;
  const [sheet, setSheet] = useState<ListSheet | null>(null);
  const [sorting, setSorting] = useState(false);
  const locked = env.lockReason !== null;
  const total = shot.beats.reduce((n, b) => n + b.durationMs, 0);
  const band = (name: string) => canvas.nodes.filter((n) => n.band === name).sort((a, b) => a.order - b.order);
  const entries = band("entry");
  const exits = band("exit");
  const refs = band("reference");
  const drafts = band("draft");
  useEffect(() => {
    if (locked) setSorting(false);
  }, [locked]);

  if (sorting) return <SortList onDone={() => setSorting(false)} />;
  return (
    <>
      <TopBar back="返回剧情分支" onBack={phone.nav.toGraph} title={phone.title} sub={[phone.lineTitle, `${shot.beats.length} 拍`, `${secs(total)} 秒`].filter(Boolean).join(" · ")}>
        <SaveButton onClick={() => setSheet({ kind: "restore" })} />
        <IconButton icon="more" label="更多" onClick={() => setSheet({ kind: "more" })} />
      </TopBar>
      <PageBanners />
      <PageBody page={`list:${shot.id}`}>
        <div className="shp-flow">
          <div className="shp-step first">
            <span className="shp-no io" />
            <PortalLine label="入口" nodes={entries.map((n) => ({ ref: n.ref, name: n.label }))} empty="开始" />
          </div>
          {shot.beats.map((b, i) => (
            <BeatStep key={b.id} beat={b} index={i} onPort={(target) => setSheet({ kind: "port", target })} />
          ))}
          <div className="shp-step end">
            <span className="shp-no io out" />
            <PortalLine label="出口" nodes={exits.map((n) => ({ ref: n.ref, name: n.label }))} empty="这里结束" />
          </div>
          <div className="shp-tail">
            {refs.length > 0 && (
              <>
                <h2>本镜用到的设定和变量</h2>
                <div className="shp-tags">
                  {refs.map((n) => {
                    if (n.ref.kind === "variable") {
                      return (
                        <button key={formatNodeRef(n.ref)} type="button" className="shp-sm logic" onClick={() => phone.nav.open(n.ref)}>
                          {variableLabel(n.ref.id, env.entityName)}
                        </button>
                      );
                    }
                    const entity = env.entities.find((e) => e.slug === n.ref.id);
                    const image = entity ? entityThumbUrl(entity) : null;
                    return (
                      <button key={formatNodeRef(n.ref)} type="button" className={`shp-sm entity${image ? "" : " bare"}`} onClick={() => phone.nav.open(n.ref)}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image */}
                        {image && <img src={image} alt="" loading="lazy" />}
                        {n.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {drafts.length > 0 && (
              <>
                <h2>还没接上的草稿</h2>
                {drafts.map((n) => (
                  <DraftCard key={formatNodeRef(n.ref)} node={n.ref} label={n.label} onAssign={() => setSheet({ kind: "assign", ref: n.ref })} />
                ))}
              </>
            )}
          </div>
        </div>
      </PageBody>
      {!locked && (
        <footer className="shp-foot list">
          <IconButton icon="undo" label="撤销" disabled={!phone.history.canUndo} onClick={phone.history.undo} />
          <IconButton icon="redo" label="重做" disabled={!phone.history.canRedo} onClick={phone.history.redo} />
          <span className="shp-sp" />
          <button type="button" className="shp-sm flat" disabled={shot.beats.length < 2} onClick={() => setSorting(true)}>
            排序
          </button>
          <button type="button" className="shp-pri add" onClick={() => setSheet({ kind: "add" })}>
            ＋ 添加
          </button>
        </footer>
      )}
      {sheet?.kind === "more" && <MoreSheet onClose={() => setSheet(null)} onRestore={() => setSheet({ kind: "restore" })} onLang={() => setSheet({ kind: "lang" })} />}
      {sheet?.kind === "restore" && <RestoreSheet onClose={() => setSheet(null)} />}
      {sheet?.kind === "lang" && <LangSheet onClose={() => setSheet(null)} />}
      {sheet?.kind === "add" && <AddSheet onClose={() => setSheet(null)} />}
      {sheet?.kind === "port" && <PortSheet target={sheet.target} onClose={() => setSheet(null)} />}
      {sheet?.kind === "assign" && <AssignSheet node={sheet.ref} onClose={() => setSheet(null)} />}
    </>
  );
}

const SAVE_TEXT = { saved: "已保存", pending: "待保存", saving: "保存中…", failed: "没存上" } as const;

function SaveButton({ onClick }: { onClick: () => void }) {
  const { save } = usePhone();
  const attention = save.conflicts.length + save.rejections.length;
  return (
    <button type="button" className={`shp-save ${save.status}${attention ? " attention" : ""}`} aria-haspopup="dialog" onClick={onClick}>
      <span role="status">{attention > 0 && save.status !== "failed" ? `${attention} 处要看` : SAVE_TEXT[save.status]}</span>
    </button>
  );
}

/** 没存上、预览恢复点、改译文:列表和详情页头下面的一条 */
export function PageBanners() {
  const { save, unsaved, preview, editLang } = usePhone();
  return (
    <>
      {save.status === "failed" && (
        <div className="shp-bar bad" role="alert">
          <span>{unsaved > 0 ? `有 ${unsaved} 处改动还没存上，先别关页面` : "改动还没存上，先别关页面"}</span>
          <button type="button" className="shp-link" onClick={save.onRetry}>
            重试
          </button>
        </div>
      )}
      {preview ? (
        <div className="shp-bar warn" role="status">
          <span>正在看 {preview.label} 的版本，只能看</span>
          <button type="button" className="shp-link" onClick={preview.restore}>
            恢复
          </button>
          <button type="button" className="shp-link" onClick={preview.exit}>
            退出
          </button>
        </div>
      ) : (
        editLang.lang && (
          <div className="shp-bar lang" role="status">
            <span>正在改{langName(editLang.lang)}译文，只能改文字</span>
            <button type="button" className="shp-link" onClick={() => editLang.setLang(null)}>
              切回{langName(editLang.source)}
            </button>
          </div>
        )
      )}
    </>
  );
}

function PortalLine({ label, nodes, empty }: { label: string; nodes: ReadonlyArray<{ ref: NodeRef; name: string }>; empty: string }) {
  const { nav } = usePhone();
  return (
    <div className="shp-portal">
      <span className="shp-dim">{label}</span>
      {nodes.length === 0
        ? <span>{empty}</span>
        : nodes.map((n, i) => (
            <span key={n.ref.id}>
              {i > 0 && "、"}
              <button type="button" onClick={() => nav.open(n.ref)}>
                {n.name}
              </button>
            </span>
          ))}
    </div>
  );
}

function BeatStep({ beat, index, onPort }: { beat: Beat; index: number; onPort: (t: PortTarget) => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { nav, gen } = phone;
  const ref: NodeRef = { kind: "beat", id: beat.id };
  const media = env.media.get(beat.id);
  const target = { kind: "beat", beatId: beat.id } as const;
  const stage = gen.busy(target) ? "busy" : beatStage(beat, media?.status);
  const chip = STAGE_CHIP[stage];
  const locked = env.lockReason !== null;
  const stale = staleVoices(beat);
  const voicing = beat.dialogue.some((l) => env.voice.stateOf(beat.id, l).state === "running");
  const problems = phone.allIssues.filter((i) => i.level === "issue" && sameNode(i.node, ref)).length;
  const first = srcsOf(phone.shot, beat.id, "first")[0];
  const canFirst = phone.ports.get(beat.id)?.first.enabled !== false;
  const card = phone.shot.choices.find((c) => c.anchorBeat === beat.id);
  return (
    <>
      <div className="shp-step" data-key={formatNodeRef(ref)}>
        <span className="shp-no">{index + 1}</span>
        <div className="shp-card">
          <button type="button" className="shp-cardb" aria-label={`第 ${index + 1} 拍，${beat.shotSize}，${chip.text}`} onClick={() => nav.open(ref)}>
            <span className="shp-beat">
              <BeatThumb media={media} ms={beat.durationMs} />
              <span className="shp-beat-text">
                <span className="shp-beat-head">
                  <strong>{beat.shotSize}</strong>
                  <Chip tone={chip.tone}>{chip.text}</Chip>
                </span>
                <span className="shp-clamp">{beat.description.trim() ? withMentions(beat.description) : "还没写情节"}</span>
              </span>
            </span>
          </button>
          {stage === "busy" && (
            <div className="shp-progress">
              <div className="shp-track" role="progressbar" aria-label="生成中">
                <i />
              </div>
              <p className="shp-note">关掉页面也会继续，好了会通知你</p>
            </div>
          )}
          {!locked && (stage === "blank" || stage === "frame" || stage === "pick") && (
            <div className="shp-next">
              {stage === "pick" && first && "node" in first ? (
                <button type="button" className="shp-sm" onClick={() => nav.open({ kind: "image", id: first.node })}>
                  挑首帧
                </button>
              ) : (
                stage === "blank" && canFirst && (
                  <button type="button" className="shp-sm" onClick={() => (first && "node" in first ? nav.open({ kind: "image", id: first.node }) : onPort({ beat: beat.id, port: "first" }))}>
                    {first ? "看首帧" : "接首帧"}
                  </button>
                )
              )}
              <button type="button" className="shp-sm go" onClick={() => gen.run(target)}>
                生成视频
              </button>
            </div>
          )}
          {(stale > 0 || problems > 0) && (
            <div className="shp-fix">
              {problems > 0 && <Chip tone="bad">{problems} 处要改</Chip>}
              {stale > 0 && <Chip tone="warn">{stale} 句台词改过，要重新配音</Chip>}
              <span className="shp-sp" />
              {!locked && stale > 0 && (
                <button
                  type="button"
                  className="shp-link"
                  disabled={voicing || env.voice.submitting}
                  onClick={() => void env.voice.generate(beat.dialogue.filter((l) => env.voice.stateOf(beat.id, l).state === "stale").map((l) => ({ beatId: beat.id, lineId: l.id })))}
                >
                  {voicing || env.voice.submitting ? "配音中…" : "配音"}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {card && <ChoiceStep card={card} index={index} />}
    </>
  );
}

export function BeatThumb({ media, ms, small }: { media: { frameUrl?: string; videoUrl?: string } | undefined; ms: number; small?: boolean }) {
  return (
    <span className={`shp-th${small ? " small" : ""}`}>
      {media?.frameUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
        <img src={media.frameUrl} alt="" loading="lazy" />
      ) : media?.videoUrl ? (
        <video src={`${media.videoUrl}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
      ) : (
        !small && <span className="shp-th-empty">没有画面</span>
      )}
      {media?.videoUrl && !small && (
        <span className="shp-play small" aria-hidden>
          <svg viewBox="0 0 20 20" width={14} height={14} focusable="false">
            <path d="M6 4l10 6-10 6z" fill="currentColor" />
          </svg>
        </span>
      )}
      {!small && <span className="shp-dur">{secs(ms)} 秒</span>}
    </span>
  );
}

function ChoiceStep({ card, index }: { card: ChoiceCard; index: number }) {
  const { nav, allIssues } = usePhone();
  const env = useEditorEnv();
  const ref: NodeRef = { kind: "choice", id: card.id };
  const problems = allIssues.filter((i) => i.level === "issue" && sameNode(i.node, ref)).length;
  return (
    <div className="shp-step" data-key={formatNodeRef(ref)}>
      <span className="shp-no sel">选</span>
      <div className="shp-card choice">
        <button type="button" className="shp-cardb" onClick={() => nav.open(ref)}>
          <strong>{card.narration.trim() || "选择"}</strong>
          <span className="shp-dim">
            第 {index + 1} 拍播完弹出 · {card.options.length} 个选项
          </span>
          {problems > 0 && <Chip tone="bad">{problems} 处要改</Chip>}
        </button>
        {card.options.map((o) => {
          const to = o.goto ? (env.shots.find((s) => s.id === o.goto)?.title?.trim() || o.goto) : o.revisit ? "回到这张卡" : "顺序继续";
          return <Row key={o.id} k={o.label} v={to} onClick={() => nav.open(o.goto ? { kind: "shot", id: o.goto } : ref)} />;
        })}
      </div>
    </div>
  );
}

function DraftCard({ node, label, onAssign }: { node: NodeRef; label: string; onAssign: () => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { images, videos } = env.board;
  const board = phone.shot.board.nodes.find((n) => n.id === node.id);
  const ai = board?.kind === "imageAi" ? images.aiNode(board.id) : undefined;
  const asset = node.kind === "video" ? videoNodeAsset(phone.shot, node.id) : undefined;
  const videoUrl = asset ? videos.urlOf(asset) : undefined;
  const url = board?.kind === "image" ? images.urlOfAsset(board.asset) : ai?.url;
  const name = board?.kind === "image" ? (images.nameOfAsset(board.asset) ?? label) : asset ? (videos.nameOf(asset) ?? "视频") : label;
  const kind = node.kind === "video" ? "视频" : ai ? (ai.status === "busy" ? "AI 图片 · 出图中" : "AI 图片") : images.fileOf(board?.kind === "image" ? board.asset : { assetId: "" })?.source === "ai" ? "AI 出过的图" : "上传的图片";
  return (
    <div className="shp-card shp-draft">
      <button type="button" onClick={() => phone.nav.open(node)}>
        {videoUrl ? (
          <span className="shp-th small">
            <video src={`${videoUrl}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
          </span>
        ) : (
          <Thumb url={url} className="shp-th small" />
        )}
        <span className="shp-draft-text">
          <span>{name}</span>
          <small>{kind}</small>
        </span>
      </button>
      {env.lockReason === null && (
        <button type="button" className="shp-link" onClick={onAssign}>
          接到…
        </button>
      )}
    </div>
  );
}

// ---------- 排序 ----------

function SortList({ onDone }: { onDone: () => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { beats } = phone.shot;
  const body = useRef<HTMLDivElement>(null);
  const grab = useRef<{ id: string; pointer: number; y: number; scroll: number; row: number; from: number } | null>(null);
  const pointerY = useRef(0);
  const [drag, setDrag] = useState<{ id: string; from: number; to: number; dy: number; row: number } | null>(null);

  const follow = () => {
    const g = grab.current;
    const el = body.current;
    if (!g || !el) return;
    const dy = pointerY.current - g.y + (el.scrollTop - g.scroll);
    setDrag({ id: g.id, from: g.from, to: dropIndex(g.from, dy, g.row, beats.length), dy, row: g.row });
  };
  // 拖到上下边缘时跟着滚
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    let frame = 0;
    const tick = () => {
      const el = body.current;
      if (el) {
        const r = el.getBoundingClientRect();
        const edge = 56;
        const over = pointerY.current < r.top + edge ? pointerY.current - (r.top + edge) : pointerY.current > r.bottom - edge ? pointerY.current - (r.bottom - edge) : 0;
        if (over !== 0) {
          const before = el.scrollTop;
          el.scrollTop += Math.max(-12, Math.min(12, over / 4));
          if (el.scrollTop !== before) follow();
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  const drop = (commit: boolean) => {
    const d = drag;
    grab.current = null;
    setDrag(null);
    if (commit && d && d.to !== d.from) phone.moveBeat(d.id, d.to);
  };
  /** 被拖的那张跟着手,经过的几张让开一行 */
  const shift = (i: number) => {
    if (!drag) return 0;
    if (i === drag.from) return drag.dy;
    if (drag.to > drag.from && i > drag.from && i <= drag.to) return -drag.row;
    if (drag.to < drag.from && i < drag.from && i >= drag.to) return drag.row;
    return 0;
  };
  const numberOf = (i: number) => {
    if (!drag) return i + 1;
    if (i === drag.from) return drag.to + 1;
    const s = shift(i);
    return i + 1 + (s > 0 ? 1 : s < 0 ? -1 : 0);
  };

  return (
    <>
      <TopBar back="回到分镜" onBack={onDone} title="排序" sub={phone.title} />
      <div className="shp-body" ref={body}>
        <div className={`shp-flow sorting${drag ? " moving" : ""}`}>
          {beats.map((b, i) => {
            const lifted = drag?.id === b.id;
            return (
              <div key={b.id} className={`shp-step${lifted ? " lifted" : ""}`} data-key={`beat:${b.id}`} style={drag ? { transform: `translateY(${shift(i)}px)` } : undefined}>
                <span className="shp-no">{numberOf(i)}</span>
                <div className="shp-card shp-sort">
                  <BeatThumb media={env.media.get(b.id)} ms={b.durationMs} small />
                  <span className="shp-draft-text">
                    <strong>第 {numberOf(i)} 拍</strong>
                    <small>
                      {b.shotSize} · {secs(b.durationMs)} 秒
                    </small>
                  </span>
                  <IconButton
                    icon="grip"
                    className="shp-grip"
                    label={`拖动第 ${i + 1} 拍；也可以按上下方向键`}
                    onPointerDown={(e) => {
                      const step = (e.currentTarget as HTMLElement).closest<HTMLElement>(".shp-step");
                      if (!step || !body.current) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      pointerY.current = e.clientY;
                      grab.current = { id: b.id, pointer: e.pointerId, y: e.clientY, scroll: body.current.scrollTop, row: step.offsetHeight, from: i };
                      setDrag({ id: b.id, from: i, to: i, dy: 0, row: step.offsetHeight });
                    }}
                    onPointerMove={(e) => {
                      if (grab.current?.pointer !== e.pointerId) return;
                      pointerY.current = e.clientY;
                      follow();
                    }}
                    onPointerUp={(e) => grab.current?.pointer === e.pointerId && drop(true)}
                    onPointerCancel={() => drop(false)}
                    onKeyDown={(e) => {
                      const d = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
                      if (!d || i + d < 0 || i + d >= beats.length) return;
                      e.preventDefault();
                      phone.moveBeat(b.id, i + d);
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <footer className="shp-foot">
        <p className="shp-note shp-sp">按住右边的把手拖动，选择会跟着它接的那一拍走</p>
        <button type="button" className="shp-pri" onClick={onDone}>
          完成
        </button>
      </footer>
    </>
  );
}
