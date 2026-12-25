"use client";

/**
 * 手机版的底部弹出(方案第 6 期,设计稿 R5T_port / gen / confirm / add / more / low / entity):
 * 接图、成片、草稿接到哪里、添加、更多、恢复点、编辑语言、镜头、本拍生成设置、生成前的确认、设定和出口。
 */
import { useState, type ReactNode } from "react";
import { useAssistantStatus, useCreatorTasks } from "@actiwave/api/react";
import type { GenQuestion } from "@actiwave/api";
import {
  autoRefOf,
  beatVideoState,
  boardNodeOf,
  capabilityLine,
  estimateText,
  nextBeatGen,
  pinAutoRefOps,
  removeAutoRefOps,
  setOp,
  type ImagePortRef,
  type NodeRef,
  type OpTarget,
  type ShotDoc,
} from "@actiwave/canvas-model";
import { CameraMove, ShotSize, boardSrcKey, type Beat, type BoardSrc } from "@actiwave/dsl";
import { PoolPicker } from "@/components/pool-picker";
import { assistantDock } from "@/lib/assistant-dock";
import { langName } from "@/lib/localization";
import { usePoolChoice } from "@/lib/pool-choice";
import { codexTypeLabel } from "../../../../codex/codex-parts";
import { entityHasImage } from "../board-images";
import { secs } from "../editor-beat";
import { setField, useEditorEnv } from "../editor-kit";
import { entityRefView, usePortal, variableRefView } from "../editor-readonly";
import { capabilityWarnings } from "../gen-settings";
import { SavePanel } from "../restore-panel";
import { usePhone } from "./phone-api";
import { OrConflict } from "./phone-conflict";
import { Chip, IconButton, Opt, Pick, Row, Sheet, TextButton, Thumb } from "@/components/phone/kit";
import { aiNodeTitle, srcsOf } from "./phone-model";

/** 接到哪个口:画面口,或者这一拍直接播的「成片」 */
export type PortTarget = ImagePortRef | { beat: string; port: "video" };

const PORT_NAME = { first: "首帧", last: "尾帧", refs: "参考图", video: "成片" } as const;

const beatNoOf = (doc: ShotDoc, id: string) => doc.beats.findIndex((b) => b.id === id) + 1;

export function PortSheet({ target, onClose }: { target: PortTarget; onClose: () => void }) {
  if ("beat" in target && target.port === "video") return <VideoSheet beatId={target.beat} onClose={onClose} />;
  return <ImagePortSheet port={target as ImagePortRef} onClose={onClose} />;
}

// ---------- 接图 ----------

function ImagePortSheet({ port, onClose }: { port: ImagePortRef; onClose: () => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const doc = phone.shot;
  const [entities, setEntities] = useState(false);
  const node = "node" in port ? boardNodeOf(doc, port.node) : undefined;
  const wired = "beat" in port ? srcsOf(doc, port.beat, port.port) : node?.kind === "imageAi" ? (node.refs ?? []) : [];
  const view = "beat" in port ? phone.ports.get(port.beat) : undefined;
  const state = "beat" in port ? view?.[port.port] : undefined;
  const auto = node && wired.length === 0 ? autoRefOf(doc, node, env.board.codex) : undefined;
  const name = "beat" in port ? PORT_NAME[port.port] : "参考图";
  const no = "beat" in port ? beatNoOf(doc, port.beat) : 0;
  const where = no > 0 ? `第 ${no} 拍的${name}` : name;
  const single = !("beat" in port) || port.port !== "refs";
  /** 现在接不了的原因 */
  const blocked =
    state && !state.enabled
      ? (state.reason ?? "这个模型用不上")
      : "beat" in port && port.port === "last" && srcsOf(doc, port.beat, "first").length === 0
        ? "尾帧要先有首帧：先接上首帧，再来接尾帧"
        : !single && state && state.used >= Math.max(1, state.limit)
          ? `参考图已经接满了，${view?.model?.label ?? "这个模型"} 最多带 ${state.limit} 张`
          : null;
  const withImage = env.entities.filter(entityHasImage);
  const act = (run: () => void) => () => {
    onClose();
    run();
  };

  if (entities) {
    return (
      <Sheet title="用哪个设定的图" onClose={onClose}>
        {withImage.map((e) => (
          <Opt key={e.slug} thumb={<Thumb url={env.board.images.urlOfSrc({ entity: e.slug })} className="shp-th square" />} title={e.name} note={codexTypeLabel(e.type)} onClick={act(() => phone.connect(port, { entity: e.slug }))} />
        ))}
      </Sheet>
    );
  }
  return (
    <Sheet title={wired.length > 0 ? where : `接${where}`} onClose={onClose}>
      {view?.choose && "beat" in port && (
        <>
          <Pick<"frames" | "refs">
            label="用首尾帧还是参考图"
            value={view.choose.current}
            options={[
              { value: "frames", label: "用首尾帧" },
              { value: "refs", label: "用参考图" },
            ]}
            onPick={(side) => phone.prefer(port.beat, side)}
          />
          <p className="shp-note">{view.model?.label ?? "这个模型"} 一次只能用一边，没用的那边留着不动。</p>
        </>
      )}
      {wired.map((src) => (
        <WiredRow
          key={boardSrcKey(src)}
          src={src}
          warn={state?.unusable[boardSrcKey(src)]}
          onOpen={"node" in src ? act(() => phone.nav.open({ kind: "image", id: src.node })) : "entity" in src ? act(() => phone.nav.open({ kind: "entity", id: src.entity })) : undefined}
          onCut={() => {
            phone.disconnect(port, src);
            if (wired.length === 1) onClose();
          }}
        />
      ))}
      {auto && node && (
        <div className="shp-wired">
          <Thumb url={env.board.images.urlOfSrc(auto)} className="shp-th small" />
          <span className="shp-opt-body">
            <span>{env.entityName(auto.entity) ?? "人物"}</span>
            <small>自动接上的人物参考</small>
          </span>
          <button type="button" className="shp-link" onClick={() => env.change((v) => pinAutoRefOps(v as ShotDoc, node.id, env.board.codex))}>
            固定
          </button>
          <button type="button" className="shp-link" onClick={() => env.change((v) => removeAutoRefOps(v as ShotDoc, node.id, env.board.codex))}>
            移除
          </button>
        </div>
      )}
      {node?.kind === "imageAi" && wired.length === 0 && !auto && Boolean(node.refsRemoved?.length) && (
        <button type="button" className="shp-link start" onClick={() => env.change((v) => [setOp(v, { kind: "node", node: node.id }, "refsRemoved", undefined)])}>
          恢复自动接人物参考
        </button>
      )}
      {blocked ? (
        <p className="shp-wbox">{blocked}</p>
      ) : (
        <>
          {wired.length > 0 && <h3 className="shp-sheet-sub">{single ? "换一张" : "再接一张"}</h3>}
          <Opt
            icon="spark"
            title="AI 出图"
            note={"beat" in port && port.port !== "refs" ? "按这一拍的剧本，一轮 2 张" : "画面提示词自己写，一轮 2 张"}
            onClick={act(() => phone.createImage("beat" in port && port.port !== "refs" ? { owner: { beatId: port.beat, when: port.port === "last" ? "end" : "start" } } : {}, port))}
          />
          {/* 选文件的窗口要在点击里直接打开(iOS) */}
          <Opt
            icon="camera"
            title="拍照或从相册选"
            note="直接用手机里的图"
            onClick={() => {
              phone.uploadImage(port);
              onClose();
            }}
          />
          <Opt icon="image" title="从素材库选" note="用过的图、AI 出过的图" onClick={act(() => phone.pickImage(port))} />
          <Opt
            icon="user"
            tone="v"
            title="用设定图"
            note={withImage.length > 0 ? `${withImage.slice(0, 3).map((e) => e.name).join("、")}${withImage.length > 3 ? "等" : ""}的图` : "还没有带图的设定"}
            disabled={withImage.length === 0}
            onClick={() => setEntities(true)}
          />
        </>
      )}
    </Sheet>
  );
}

/** 口上现在接着的一张:点图打开,右边断开 */
function WiredRow({ src, warn, onOpen, onCut }: { src: BoardSrc; warn?: string; onOpen?: () => void; onCut: () => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { images } = env.board;
  const node = "node" in src ? boardNodeOf(phone.shot, src.node) : undefined;
  const title = "entity" in src ? `${env.entityName(src.entity) ?? "设定"}的图` : node?.kind === "image" ? (images.nameOfAsset(node.asset) ?? "图片") : node ? aiNodeTitle(phone.shot, node.id) : "上一拍的末帧";
  const note = "entity" in src ? "设定换图后自动跟着换" : node?.kind === "imageAi" ? "AI 图片" : node ? "图片" : "";
  return (
    <div className="shp-wired">
      <button type="button" onClick={onOpen} disabled={!onOpen} aria-label={`打开 ${title}`}>
        <Thumb url={images.urlOfSrc(src)} className="shp-th small" />
        <span className="shp-opt-body">
          <span>{title}</span>
          <small className={warn ? "warn" : undefined}>{warn ?? note}</small>
        </span>
      </button>
      {onOpen && (
        <button type="button" className="shp-link" onClick={onOpen}>
          打开
        </button>
      )}
      <button type="button" className="shp-link" onClick={onCut}>
        断开
      </button>
    </div>
  );
}

// ---------- 成片 ----------

function VideoSheet({ beatId, onClose }: { beatId: string; onClose: () => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const beat = phone.shot.beats.find((b) => b.id === beatId);
  if (!beat) return null;
  const state = beatVideoState(beat);
  const name = state.kind === "asset" ? (env.board.videos.nameOf(state.asset) ?? "指定的视频") : null;
  return (
    <Sheet title={`第 ${beatNoOf(phone.shot, beatId)} 拍播哪段视频`} onClose={onClose}>
      <Opt
        icon="spark"
        on={state.kind === "generated"}
        title="用生成的视频"
        note="播这一拍最新生成好的"
        onClick={() => {
          onClose();
          if (state.kind !== "generated") phone.beatVideo(beatId, "generated");
        }}
      />
      {name && <Opt icon="play" on title={name} note="现在指定播这一段" onClick={onClose} />}
      <Opt
        icon="camera"
        title="从手机里选一段"
        note="MP4（H.264 编码），80MB 以内"
        onClick={() => {
          phone.beatVideo(beatId, "upload");
          onClose();
        }}
      />
      <Opt
        icon="play"
        title="从素材库选"
        note="上传过的、生成过的视频"
        onClick={() => {
          onClose();
          phone.beatVideo(beatId, "library");
        }}
      />
      <Opt
        icon="close"
        on={state.kind === "none"}
        title="不放视频"
        note="这一拍只显示首帧"
        onClick={() => {
          onClose();
          if (state.kind !== "none") phone.beatVideo(beatId, "none");
        }}
      />
    </Sheet>
  );
}

// ---------- 草稿接到哪里 ----------

export function AssignSheet({ node, onClose }: { node: NodeRef; onClose: () => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { shot } = phone;
  const video = node.kind === "video";
  return (
    <Sheet title={video ? "给哪一拍播" : "接到哪里"} onClose={onClose}>
      {shot.beats.map((b, i) => {
        const media = env.media.get(b.id);
        const head = (
          <>
            <Thumb url={media?.frameUrl} className="shp-th small" />
            <span className="shp-opt-body">
              <span>第 {i + 1} 拍</span>
              <small className="shp-clamp one">{b.description.trim() || b.shotSize}</small>
            </span>
          </>
        );
        if (video) {
          return (
            <button
              key={b.id}
              type="button"
              className="shp-opt"
              onClick={() => {
                onClose();
                phone.assignVideo(b.id, node.id);
              }}
            >
              {head}
            </button>
          );
        }
        const view = phone.ports.get(b.id);
        return (
          <div key={b.id} className="shp-assign">
            <div className="shp-wired">{head}</div>
            <div className="shp-assign-ports">
              {(["first", "last", "refs"] as const).map((port) => {
                const used = srcsOf(shot, b.id, port).length;
                const st = view?.[port];
                const off = st?.enabled === false || (port === "last" && srcsOf(shot, b.id, "first").length === 0) || (port === "refs" && st !== undefined && st.used >= Math.max(1, st.limit));
                const label = port === "refs" ? "参考图" : used > 0 ? `换${PORT_NAME[port]}` : PORT_NAME[port];
                return (
                  <button
                    key={port}
                    type="button"
                    className="shp-sm"
                    disabled={off}
                    onClick={() => {
                      onClose();
                      phone.connect({ beat: b.id, port }, { node: node.id });
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </Sheet>
  );
}

// ---------- 添加 ----------

export function AddSheet({ onClose }: { onClose: () => void }) {
  const phone = usePhone();
  const [media, setMedia] = useState(false);
  const { beats, choices } = phone.shot;
  const used = new Set(choices.map((c) => c.anchorBeat));
  const free = [...beats].reverse().find((b) => !used.has(b.id));
  const act = (run: () => void) => () => {
    onClose();
    run();
  };
  if (media) {
    return (
      <Sheet title="图片或视频" onClose={onClose}>
        <Opt
          icon="camera"
          title="拍照或从相册选图片"
          note="直接用手机里的图"
          onClick={() => {
            phone.uploadImage();
            onClose();
          }}
        />
        <Opt icon="image" title="从素材库选图片" note="用过的图、AI 出过的图" onClick={act(() => phone.pickImage())} />
        <Opt icon="spark" title="AI 出图" note="不跟着哪一拍，画面提示词自己写" onClick={act(() => phone.createImage({}))} />
        <Opt
          icon="play"
          tone="g"
          title="从手机里选视频"
          note="MP4（H.264 编码），80MB 以内"
          onClick={() => {
            phone.uploadVideo();
            onClose();
          }}
        />
        <Opt icon="play" tone="g" title="从素材库选视频" note="上传过的、生成过的视频" onClick={act(() => phone.pickVideo())} />
      </Sheet>
    );
  }
  const openNew = (ref: NodeRef | undefined) => ref && phone.nav.open(ref);
  return (
    <Sheet title="添加" onClose={onClose}>
      <Opt
        icon="shot"
        title="节拍"
        note={`加在第 ${beats.length} 拍后面`}
        onClick={act(() => {
          const id = phone.addBeat();
          openNew(id ? { kind: "beat", id } : undefined);
        })}
      />
      <Opt
        icon="graph"
        tone="a"
        title="选择"
        note={free ? `接在第 ${beatNoOf(phone.shot, free.id)} 拍后面，播完弹出` : "每一拍后面都已经接了选择"}
        disabled={!free}
        onClick={act(() => {
          const id = free && phone.addChoice(free.id);
          openNew(id ? { kind: "choice", id } : undefined);
        })}
      />
      <Opt icon="image" title="图片或视频" note="先放进草稿，再接到要用的地方" onClick={() => setMedia(true)} />
    </Sheet>
  );
}

// ---------- 更多、恢复点、编辑语言 ----------

export function MoreSheet({ onClose, onRestore, onLang }: { onClose: () => void; onRestore: () => void; onLang: () => void }) {
  const phone = usePhone();
  const { projectId } = useEditorEnv();
  const assistant = useAssistantStatus().data?.enabled === true;
  const { editLang } = phone;
  const running = useCreatorTasks().data?.items.filter((t) => t.status === "pending" || t.status === "running").length;
  const act = (run: () => void) => () => {
    onClose();
    run();
  };
  return (
    <Sheet title={phone.title} onClose={onClose}>
      <div className="shp-list menu">
        <Row k="本镜属性" v="名称、章节、配乐" onClick={act(() => phone.nav.open({ kind: "shot", id: phone.shot.id }))} />
        <Row k="恢复到之前的版本" onClick={onRestore} />
        {editLang.targets.length > 0 && <Row k="编辑语言" v={langName(editLang.lang ?? editLang.source)} onClick={onLang} />}
        {assistant && <Row k="问 AI 小秘书" onClick={act(() => assistantDock.setOpen(true))} />}
      </div>
      <div className="shp-list menu">
        <Row k="试玩草稿" onClick={act(() => phone.nav.goTo(`/create/projects/${projectId}/play`))} />
        <Row k="任务队列" v={running === undefined ? undefined : running ? `${running} 个在跑` : "没有在跑的"} onClick={act(() => phone.nav.goTo("/create/tasks"))} />
      </div>
    </Sheet>
  );
}

export function RestoreSheet({ onClose }: { onClose: () => void }) {
  const { save } = usePhone();
  return (
    <Sheet title="保存和恢复" onClose={onClose}>
      <div className="shp-save-panel">
        <SavePanel {...save} undoName="列表左下角的撤销" onClose={onClose} />
      </div>
    </Sheet>
  );
}

export function LangSheet({ onClose }: { onClose: () => void }) {
  const { editLang } = usePhone();
  return (
    <Sheet title="编辑语言" onClose={onClose}>
      {[null, ...editLang.targets].map((l) => (
        <Opt
          key={l ?? ""}
          on={l === editLang.lang}
          title={l ? langName(l) : `${langName(editLang.source)}（原文）`}
          note={l ? "只改译文，结构不动" : "改剧本和画面"}
          onClick={() => {
            onClose();
            if (l !== editLang.lang) editLang.setLang(l);
          }}
        />
      ))}
    </Sheet>
  );
}

// ---------- 镜头 ----------

export function LensSheet({ beat, onNote, onClose }: { beat: Beat; onNote: () => void; onClose: () => void }) {
  const env = useEditorEnv();
  const t: OpTarget = { kind: "beat", beat: beat.id };
  const setMs = (ms: number) => setField(env, t, "durationMs", Math.max(500, Math.min(60000, ms)));
  return (
    <Sheet title="镜头" done onClose={onClose}>
      <div className="shp-group">
        <h3>镜位</h3>
        <OrConflict target={t} field="shotSize" label="镜位">
          <Pick label="镜位" cols={4} value={beat.shotSize} options={ShotSize.options.map((v) => ({ value: v, label: v }))} onPick={(v) => setField(env, t, "shotSize", v)} />
        </OrConflict>
      </div>
      <div className="shp-group">
        <h3>运镜</h3>
        <OrConflict target={t} field="cameraMove" label="运镜">
          <Pick label="运镜" cols={4} value={beat.cameraMove} options={CameraMove.options.map((v) => ({ value: v, label: v }))} onPick={(v) => setField(env, t, "cameraMove", v)} />
        </OrConflict>
        <OrConflict target={t} field="cameraMoveNote" label="运镜补充">
          <TextButton label="运镜补充" value={beat.cameraMoveNote ?? ""} empty="补充：方向、节奏、对准谁" onClick={onNote} />
        </OrConflict>
      </div>
      <OrConflict target={t} field="durationMs" label="时长" format={(v) => `${secs(Number(v))} 秒`}>
        <div className="shp-step-row">
          <h3>时长</h3>
          <IconButton icon="minus" label="减 0.5 秒" className="line" disabled={beat.durationMs <= 500} onClick={() => setMs(beat.durationMs - 500)} />
          <output aria-live="polite">{secs(beat.durationMs)} 秒</output>
          <IconButton icon="plus" label="加 0.5 秒" className="line" disabled={beat.durationMs >= 60000} onClick={() => setMs(beat.durationMs + 500)} />
        </div>
      </OrConflict>
    </Sheet>
  );
}

// ---------- 本拍生成设置 ----------

export function GenSheet({ beatId, promptChars, onClose }: { beatId: string; promptChars: number; onClose: () => void }) {
  const phone = usePhone();
  const { lockReason } = useEditorEnv();
  const [pool, setPool] = usePoolChoice();
  const { models, work } = phone.gen;
  const s = phone.gen.settings(beatId);
  if (!s) return null;
  const model = s.model;
  const locked = lockReason !== null;
  const count = phone.shot.beats.length;
  const current = s.overridden && model && !s.blocked ? { modelKey: model.key, ...(s.resolution ? { resolution: s.resolution } : {}) } : undefined;
  const warnings = [...(s.blocked ? [s.blocked] : []), ...s.notices, ...capabilityWarnings(s, phone.ports.get(beatId), promptChars)];
  const resolutions = model?.capabilities.resolutions ?? [];
  return (
    <Sheet title={`第 ${beatNoOf(phone.shot, beatId)} 拍怎么生成`} done onClose={onClose}>
      <p className="shp-note tight">
        {s.overridden ? "这一拍单独设置，和作品默认不同" : "现在跟作品默认一样，改了只影响这一拍"}
        {s.overridden && !locked && (
          <button type="button" className="shp-link" onClick={() => phone.gen.set(beatId, undefined)}>
            恢复作品默认
          </button>
        )}
      </p>
      {!model && <p className="shp-wbox">后台还没有可用的视频模型，请管理员在后台配好渠道和价格。</p>}
      {models
        .filter((m) => !m.offline || m.key === model?.key)
        .map((m) => (
          <Opt
            key={m.key}
            on={m.key === model?.key}
            disabled={locked || m.offline}
            title={<strong>{m.offline ? `${m.label}（已下线）` : m.label}</strong>}
            note={capabilityLine(m.capabilities)}
            tag={s.workModel?.key === m.key ? <Chip tone="run">作品默认</Chip> : undefined}
            onClick={() => m.key !== model?.key && phone.gen.set(beatId, nextBeatGen(models, work, { modelKey: m.key }))}
          />
        ))}
      {model && !s.blocked && resolutions.length > 0 && (
        <div className="shp-step-row">
          <h3>分辨率</h3>
          <Pick
            label="分辨率"
            value={resolutions.find((r) => r.toLowerCase() === s.resolution?.toLowerCase())}
            options={resolutions.map((r) => ({ value: r, label: r }))}
            disabled={locked}
            onPick={(r) => phone.gen.set(beatId, nextBeatGen(models, work, { modelKey: model.key, resolution: r }))}
          />
        </div>
      )}
      {model && (
        <div className="shp-step-row pool">
          <h3>从哪扣</h3>
          <PoolPicker skill="video.beat" value={pool} onChange={setPool} estimateMpt={s.estimate?.mpt} disabled={locked} />
        </div>
      )}
      {warnings.map((w) => (
        <p key={w} className="shp-wbox">
          {w}
        </p>
      ))}
      {model && (
        <div className="shp-total">
          <span className="shp-sp">
            <strong>{s.estimate ? estimateText(s.estimate) : "这一档没配价格，算不出来"}</strong>
            <small>
              {s.durationSec} 秒，按实际用量结算
              {s.durationSec !== s.beatSec && `（这一拍 ${s.beatSec} 秒，模型按 ${s.durationSec} 秒出）`}
            </small>
          </span>
          {count > 1 && !locked && (
            <button
              type="button"
              className="shp-link"
              onClick={() => {
                phone.gen.setAll(current);
                phone.notify(`这套设置用到了全部 ${count} 拍`);
                onClose();
              }}
            >
              用到全部 {count} 拍
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}

// ---------- 生成前的确认 ----------

const QUESTION_TITLE = (q: GenQuestion, what: "video" | "image") =>
  q.kind === "prefer" ? "用首尾帧还是用参考图" : q.kind === "unusable" ? "有接上的图这个模型用不上" : what === "video" ? "这一拍没有接首帧" : "一张图都不带";

export function ConfirmSheet() {
  const phone = usePhone();
  const c = phone.gen.confirm;
  const [picking, setPicking] = useState(false);
  if (!c) return null;
  const q = c.question;
  let body: ReactNode;
  if (picking) {
    body = c.fitModels.map((m) => <Opt key={m.key} title={m.label} onClick={() => c.onModel(m.key)} />);
  } else if (q.kind === "prefer") {
    body = (
      <>
        <p className="shp-confirm-text">{q.message}</p>
        <button type="button" className="shp-pri wide" onClick={() => c.onPrefer("refs")}>
          用参考图
        </button>
        <button type="button" className="shp-sec wide" onClick={() => c.onPrefer("frames")}>
          用首尾帧
        </button>
      </>
    );
  } else if (q.kind === "unusable") {
    body = (
      <>
        <p className="shp-confirm-text">{q.message}</p>
        {q.items.length > 1 &&
          q.items.map((i) => (
            <p key={i.port} className="shp-note">
              <strong>{PORT_NAME[i.port]}</strong> {i.reason}
            </p>
          ))}
        <button type="button" className="shp-pri wide" onClick={() => c.onAnswer({ unusable: "drop" })}>
          {q.keep !== undefined && q.items.length === 1 ? `只带前 ${q.keep} 张` : "这次不带它"}
        </button>
        {c.fitModels.length > 0 && (
          <button type="button" className="shp-sec wide" onClick={() => setPicking(true)}>
            换模型
          </button>
        )}
      </>
    );
  } else {
    const go = `直接生成${c.estimate ? ` · ${c.estimate}` : ""}`;
    // 没接首帧时先出首帧是主按钮:画面能和其它拍对上(设计稿)
    body = (
      <>
        <p className="shp-confirm-text">{c.what === "video" ? "模型只按提示词出画面，人物和场景可能和其它拍对不上。" : q.message}</p>
        {c.canMakeFirst && (
          <button type="button" className="shp-pri wide" onClick={c.onMakeFirst}>
            先出首帧
          </button>
        )}
        <button type="button" className={c.canMakeFirst ? "shp-sec wide" : "shp-pri wide"} onClick={() => c.onAnswer({ noImage: "go" })}>
          {go}
        </button>
      </>
    );
  }
  const title = picking ? "换成哪个模型" : QUESTION_TITLE(q, c.what);
  return (
    <Sheet
      label={title}
      head={
        <div className="shp-sheet-head low">
          <h2>{title}</h2>
        </div>
      }
      onClose={c.onCancel}
    >
      {body}
      <button type="button" className="shp-link quiet" onClick={c.onCancel}>
        取消
      </button>
    </Sheet>
  );
}

// ---------- 设定、变量、出口:半屏,盖在原来那一页上 ----------

export function RefSheet({ node, onClose }: { node: NodeRef; onClose: () => void }) {
  if (node.kind === "entity") return <EntitySheet id={node.id} onClose={onClose} />;
  if (node.kind === "variable") return <VariableSheet id={node.id} onClose={onClose} />;
  return <PortalSheet id={node.id} onClose={onClose} />;
}

function Facts({ rows }: { rows: ReadonlyArray<{ key: string; label: string; value: ReactNode }> }) {
  return (
    <div className="shp-list">
      {rows.map((r) => (
        <Row key={r.key} k={r.label} v={r.value} />
      ))}
    </div>
  );
}

function RefHead({ image, title, kind, text, onClose }: { image?: string | null; title: string; kind: string; text?: string; onClose: () => void }) {
  return (
    <div className="shp-ref-head">
      {image && <Thumb url={image} className="shp-th big" />}
      <div>
        <h2>{title}</h2>
        <p className="shp-note">{kind}</p>
        {text && <p className="shp-clamp three">{text}</p>}
      </div>
      <IconButton icon="close" label="关闭" onClick={onClose} />
    </div>
  );
}

function EntitySheet({ id, onClose }: { id: string; onClose: () => void }) {
  const env = useEditorEnv();
  const { nav } = usePhone();
  const view = entityRefView(env, id);
  if (!view) return <Missing text="这个设定已经不在设定集里了。" onClose={onClose} />;
  const { ent, image, rows } = view;
  return (
    <Sheet
      routed
      label={ent.name}
      onClose={onClose}
      head={<RefHead image={image} title={ent.name} kind={[codexTypeLabel(ent.type), ent.player?.title].filter(Boolean).join(" · ")} text={ent.visualPrompt || ent.profile} onClose={onClose} />}
    >
      <Facts rows={rows.filter((r) => r.key !== "type")} />
      <button type="button" className="shp-sec wide" onClick={() => nav.goTo(`/create/projects/${env.projectId}/codex?type=${ent.type}&entity=${encodeURIComponent(id)}`)}>
        去人物与场景页
      </button>
    </Sheet>
  );
}

function VariableSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const env = useEditorEnv();
  const { nav } = usePhone();
  const view = variableRefView(env, id);
  if (!view) return <Missing text="这个变量没有声明，在作品结构里声明后才会生效。" onClose={onClose} />;
  return (
    <Sheet routed label={view.label} onClose={onClose} head={<RefHead title={view.label} kind="变量" text={view.decl.description} onClose={onClose} />}>
      <Facts rows={view.rows} />
      <button type="button" className="shp-sec wide" onClick={() => nav.goTo(`/create/projects/${env.projectId}`)}>
        去作品结构
      </button>
    </Sheet>
  );
}

function PortalSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { nav, canvas } = usePhone();
  const portal = usePortal(id);
  const entry = canvas.nodes.some((n) => n.ref.kind === "shot" && n.ref.id === id && n.band === "entry");
  return (
    <Sheet routed label={portal.title} onClose={onClose} head={<RefHead image={portal.thumbUrl} title={portal.title} kind={entry ? "从这一镜过来" : "去这一镜"} text={portal.summary} onClose={onClose} />}>
      {portal.failed && <p className="shp-wbox">读不到这一镜的内容</p>}
      <Facts rows={portal.rows} />
      <button type="button" className="shp-pri wide" onClick={() => nav.enterShot(id)}>
        进入这一镜
      </button>
    </Sheet>
  );
}

function Missing({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <Sheet routed title="找不到了" onClose={onClose}>
      <p className="shp-confirm-text">{text}</p>
    </Sheet>
  );
}

/** 从连接里点开、目标不止一个时:列出来选一个 */
export function TargetsSheet({ title, rows, onClose }: { title: string; rows: ReadonlyArray<{ key: string; text: string; note?: string; target?: NodeRef }>; onClose: () => void }) {
  const { nav } = usePhone();
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="shp-list menu">
        {rows.map((r) => (
          <Row
            key={r.key}
            k={r.text}
            v={r.note}
            onClick={
              r.target
                ? () => {
                    onClose();
                    nav.open(r.target!);
                  }
                : undefined
            }
          />
        ))}
      </div>
    </Sheet>
  );
}
