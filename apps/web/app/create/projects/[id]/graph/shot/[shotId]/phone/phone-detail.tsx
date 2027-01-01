"use client";

/**
 * 手机竖屏的详情页(方案第 6 期,设计稿 R5T_beat / choice / img):节拍、选择、AI 图片、图片、视频、本镜属性。
 * 上面是画面,往下是文字(点一下全屏写)、设置和连接(点一行从底部弹出或跳过去),最下面是主操作。
 * 每一处改动和电脑上的编辑弹层是同一套(editor-*.tsx 里的 rows、commit),只是换了摆法。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { beatVideoState, deleteOp, disconnectImageOps, insertOp, moveToIndexOp, setOp, type NodeRef, type OpTarget, type ShotDoc } from "@actiwave/canvas-model";
import { ChoiceOption, PROMPT_TEXT_MAX, l10nKey, l10nPrefix, newContentId, type Beat, type ChoiceCard, type DialogueLine } from "@actiwave/dsl";
import type { LocalizationUnitView } from "@actiwave/api";
import { langName, rowState, shotOwnUnits, shownText, unitsUnder, voiceBlock, voiceState, ROW_STATE_LABEL } from "@/lib/localization";
import { conditionText, effectText } from "../../../chapter-view";
import { ConditionEditor } from "../../../condition-editor";
import type { BeatMedia } from "../beat-media";
import { connectionsOf, type ConnGroup } from "../connections";
import { beatPromptProps, beatRows, secs } from "../editor-beat";
import { NUMBERS, choiceRows, freshOptionId } from "../editor-choice";
import { useImageAi, useImageFile } from "../editor-image";
import type { LowRow } from "@/components/editor-modal/parts";
import { FieldIssues, conflictOf, setField, useEditorEnv, type EditorEnv } from "../editor-kit";
import { TextModelChoice, textModelLine } from "@/components/editor-modal/text-model";
import { promptValueText, usePromptField, type PromptEditorProps } from "../editor-prompt";
import { shotRows } from "../editor-shot";
import { useVideoFile } from "../editor-video";
import { EffectListEditor } from "../shot-fields";
import { LINE_VOICE_LABEL, type LineVoiceState } from "../use-voice-jobs";
import { usePhone } from "./phone-api";
import { OrConflict, PhoneConflict } from "./phone-conflict";
import { Chip, ConfirmRow, IconButton, LowRows, Opt, PageBody, Row, Sect, Sheet, TextButton, TopBar, type ChipTone } from "@/components/phone/kit";
import { PageBanners } from "./phone-list";
import { AI_NODE_LABEL, STAGE_CHIP, aiNodeTitle, beatStage, portsOfNode, srcKind, srcsOf, swipeStep } from "./phone-model";
import { AssignSheet, GenSheet, LensSheet, PortSheet, TargetsSheet, type PortTarget } from "./phone-sheets";
import { TextPage, type TextFieldSpec } from "./phone-text";

const SHOT: OpTarget = { kind: "shot" };

/** 低频设置;页面锁着时点不开 */
function SettingRows(props: { rows: readonly LowRow[]; bare?: boolean }) {
  return <LowRows locked={useEditorEnv().lockReason !== null} {...props} />;
}

/** 画面:有视频点一下就在原处播,没有就是图 */
export function Cover({ media, alt, className, empty, children }: { media: Pick<BeatMedia, "videoUrl" | "frameUrl"> | undefined; alt: string; className?: string; empty?: ReactNode; children?: ReactNode }) {
  const [playing, setPlaying] = useState(false);
  const url = media?.videoUrl;
  useEffect(() => setPlaying(false), [url]);
  return (
    <div className={`shp-cov${className ? ` ${className}` : ""}`}>
      {playing && url ? (
        <video src={url} poster={media?.frameUrl} controls autoPlay playsInline />
      ) : media?.frameUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
        <img src={media.frameUrl} alt={alt} />
      ) : url ? (
        <video src={`${url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} aria-label={alt} />
      ) : (
        <div className="shp-cov-empty">{empty}</div>
      )}
      {!playing && children}
      {url && !playing && (
        <button type="button" className="shp-play" aria-label="播放" onClick={() => setPlaying(true)}>
          <svg viewBox="0 0 20 20" width={26} height={26} aria-hidden focusable="false">
            <path d="M6 4l10 6-10 6z" fill="currentColor" />
          </svg>
        </button>
      )}
    </div>
  );
}

/** ⋯ 菜单:复制、删除,和这种节点自己的几项 */
function NodeMenu({ node, title, onClose, children }: { node: NodeRef; title: string; onClose: () => void; children?: ReactNode }) {
  const phone = usePhone();
  const what = node.kind === "beat" ? "这一拍" : node.kind === "choice" ? "这张选择卡" : node.kind === "video" ? "这段视频" : "这张图";
  const copyable = node.kind === "beat" || node.kind === "choice";
  const copyBlock = copyable ? phone.copyBlock(node) : null;
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="shp-list menu">
        {children}
        {copyable && (
          <Row
            k={`复制${what}`}
            v={copyBlock ?? undefined}
            disabled={copyBlock !== null}
            onClick={() => {
              const copy = phone.duplicate(node);
              onClose();
              if (copy) phone.nav.swap(copy);
            }}
          />
        )}
        <ConfirmRow
          label={`删除${what}`}
          disabled={phone.removeBlock(node)}
          onConfirm={() => {
            onClose();
            if (phone.remove(node)) phone.nav.up();
          }}
        />
      </div>
    </Sheet>
  );
}

/** 连接:一组一行;一个目标点了直接过去,多个先列出来 */
function ConnRows({ groups, titles, extra }: { groups: readonly ConnGroup[]; titles: Record<string, string>; extra?: (g: ConnGroup) => { v: ReactNode; onClick?: () => void } | undefined }) {
  const { nav } = usePhone();
  const [open, setOpen] = useState<string | null>(null);
  const shown = groups.filter((g) => titles[g.key] !== undefined && (g.rows.length > 0 || extra?.(g)));
  const current = shown.find((g) => g.key === open);
  if (shown.length === 0) return null;
  return (
    <div className="shp-list">
      {shown.map((g) => {
        const more = g.rows.length === 0 ? extra?.(g) : undefined;
        const targets = g.rows.filter((r) => r.target);
        return (
          <Row
            key={g.key}
            k={titles[g.key]}
            v={more ? more.v : g.rows.map((r) => r.text).join("、")}
            onClick={more ? more.onClick : targets.length === 1 && g.rows.length === 1 ? () => nav.open(targets[0]!.target!) : targets.length > 0 ? () => setOpen(g.key) : undefined}
          />
        );
      })}
      {current && <TargetsSheet title={titles[current.key]!} rows={current.rows} onClose={() => setOpen(null)} />}
    </div>
  );
}

function useConnections(ref: NodeRef): ConnGroup[] {
  const env = useEditorEnv();
  const { canvas } = usePhone();
  return connectionsOf(ref, env.shot, canvas, { entityName: env.entityName, imageName: env.board.imageName, canAddImage: env.board.canAddImage, videoName: env.board.videos.nameOf });
}

// ---------- 译文 ----------

/** 一条译文:原文、译文,AI 重译 / 自己改 / 配音 */
function UnitCard({ unit, onEdit }: { unit: LocalizationUnitView; onEdit: () => void }) {
  const desk = useEditorEnv().desk!;
  const state = rowState(unit);
  const tone: ChipTone | undefined = state === "stale" || state === "missing" ? "warn" : state === "reviewed" ? "ok" : undefined;
  const voice = unit.speaker ? voiceState(unit) : null;
  const block = unit.speaker && desk.view ? voiceBlock(unit, desk.view) : null;
  const ai = desk.aiKeys.has(unit.key);
  const confirmable = Boolean(unit.value) && state !== "reviewed" && state !== "missing";
  return (
    <div className="shp-txt unit">
      <span className="shp-hd">
        {unit.label}
        <Chip tone={tone}>{state === "stale" ? "原文改过，要重译" : ROW_STATE_LABEL[state]}</Chip>
      </span>
      <p className="shp-dim">{unit.source}</p>
      <p className="shp-unit-value" lang={desk.lang}>
        {unit.value ?? "还没译"}
      </p>
      {(unit.issues ?? []).map((i) => (
        <p key={i.code} className="shc-issue warning">
          {i.message}
        </p>
      ))}
      <div className="shp-unit-acts">
        <button type="button" className="shp-sm" disabled={desk.busy || ai} onClick={() => void desk.retranslate(unit.key)}>
          {ai ? "AI 译中…" : unit.value ? "AI 重译" : "AI 译"}
        </button>
        <button type="button" className="shp-sm" onClick={onEdit}>
          自己改
        </button>
        {confirmable && (
          <button type="button" className="shp-sm" disabled={desk.busy} onClick={() => void desk.save([{ key: unit.key, value: unit.value!, origin: unit.origin ?? "human", reviewed: true }])}>
            {state === "stale" ? "不用改" : "确认"}
          </button>
        )}
        {voice && voice === "ready" && unit.voice?.url ? (
          <button type="button" className="shp-sm" onClick={() => desk.play(unit.voice!.url!)}>
            试听
          </button>
        ) : (
          voice && (
            <button type="button" className="shp-sm" disabled={Boolean(block) || voice === "pending" || desk.voiceKeys.has(unit.key)} onClick={() => desk.voiceOne(unit.key)}>
              {voice === "pending" ? "配音中…" : voice === "stale" ? "重新配音" : "配音"}
            </button>
          )
        )}
      </div>
      {voice && block && <p className="shp-note">{block}</p>}
    </div>
  );
}

const unitFields = (env: EditorEnv, units: readonly LocalizationUnitView[]): TextFieldSpec[] =>
  units.map((u) => ({
    key: `tr:${u.key}`,
    name: `${u.label} · ${langName(env.desk!.lang)}`,
    value: u.value ?? "",
    placeholder: "还没译，写在这里",
    lead: <p className="shp-text-source">{u.source}</p>,
    inserts: [...new Set([...u.source.matchAll(/@(?:\{([^}]+)\}|([^\s@，,。;；:：!！?？()（）【】"“”'‘’]+))/g)].map((m) => m[1] ?? m[2]!))].map((token) => {
      const id = env.desk!.mentions.resolve(token);
      const name = id ? env.desk!.mentions.names.get(id) : undefined;
      const label = name?.translated ?? name?.name ?? token;
      return { label: `@${label}`, text: `@{${label}}` };
    }),
    save: (next) => void env.desk!.save([{ key: u.key, value: next.trim() || null }]),
  }));

function TranslationSect({ units, note, onEdit }: { units: readonly LocalizationUnitView[]; note: string; onEdit: (key: string) => void }) {
  const desk = useEditorEnv().desk!;
  return (
    <Sect title={`${langName(desk.lang)}译文`}>
      {desk.isLoading && <p className="shp-note">正在读译文…</p>}
      {desk.error && <p className="shc-issue issue">{desk.error.message || "读不到译文"}</p>}
      {desk.notice && (
        <p className={desk.notice.error ? "shc-issue issue" : "shp-note"} role="status">
          {desk.notice.text}
        </p>
      )}
      {units.map((u) => (
        <UnitCard key={u.key} unit={u} onEdit={() => onEdit(`tr:${u.key}`)} />
      ))}
      {!desk.isLoading && !desk.error && units.length === 0 && <p className="shp-note">这里没有要翻译的文字。</p>}
      <p className="shp-note">{note}</p>
    </Sect>
  );
}

// ---------- 提示词 ----------

function PromptSect({ props, onEdit }: { props: PromptEditorProps; onEdit: () => void }) {
  const env = useEditorEnv();
  const p = usePromptField(props);
  const phone = usePhone();
  const text = props.value === undefined ? (props.resolved?.text ?? "") : props.value.text;
  const tone: ChipTone | undefined = p.writing ? "run" : p.tag.cls === "prompt-stale" ? "warn" : undefined;
  return (
    <Sect
      title={props.title}
      chip={<Chip tone={tone}>{p.tag.text}</Chip>}
      action={
        env.lockReason !== null ? undefined : p.writing ? (
          <button type="button" className="shp-link" onClick={() => env.prompt.writes.stop(props.writeTarget)}>
            停止
          </button>
        ) : (
          <button type="button" className="shp-link" onClick={() => (p.aiBlocked ? phone.notify(p.aiBlocked) : env.prompt.writes.start(props.writeTarget, p.mode))}>
            {p.aiLabel.replace("✦ ", "")}
          </button>
        )
      }
    >
      {p.conflict ? (
        <PhoneConflict conflict={p.conflict} label={props.title} format={promptValueText} />
      ) : (
        <button type="button" className={`shp-txt prompt${p.follows ? " follow" : ""}${p.writing ? " writing" : ""}`} disabled={p.locked || Boolean(p.writing)} onClick={onEdit}>
          <span className="shp-clamp three">{text || (props.noScript ?? "没写")}</span>
          {text && <span className="shp-more">展开全文</span>}
        </button>
      )}
      {p.over && (
        <p className="shc-issue issue">
          {p.sent.length} 字，超过 {props.limit!.model} 的上限 {props.limit!.max} 字，先压缩一下
        </p>
      )}
      {props.resolved?.warnings.map((w) => (
        <p key={w} className="shc-issue warning">
          {w}
        </p>
      ))}
    </Sect>
  );
}

/** 全屏写提示词时下面那一行:字数、恢复跟随剧本、写提示词的模型 */
function PromptFoot({ props }: { props: PromptEditorProps }) {
  const env = useEditorEnv();
  const p = usePromptField(props);
  const [models, setModels] = useState(false);
  return (
    <>
      <span className={`shp-note${p.over ? " over" : ""}`}>
        {p.sent.length}
        {props.limit ? ` / ${props.limit.max} 字` : " 字"}
      </span>
      {!p.follows && !props.noScript && (
        <button type="button" className="shp-link" onClick={p.restore}>
          恢复跟随剧本
        </button>
      )}
      <span className="shp-sp" />
      <button type="button" className="shp-link clip" onClick={() => setModels(true)}>
        {textModelLine(env.prompt.textModel)}
      </button>
      {models && (
        <Sheet title="写提示词的模型" done onClose={() => setModels(false)}>
          <p className="shp-note tight">整部作品通用，节拍和图片的提示词都用它；按实际用量结算</p>
          <TextModelChoice pick={env.prompt.textModel} locked={p.locked} />
        </Sheet>
      )}
    </>
  );
}

const promptField = (props: PromptEditorProps, commit: (next: string) => string | null): TextFieldSpec => ({
  key: "prompt",
  name: props.title,
  value: props.value === undefined ? (props.resolved?.text ?? "") : props.value.text,
  placeholder: !props.resolved && props.noScript ? props.noScript : "清空就回到跟随剧本",
  maxLength: PROMPT_TEXT_MAX,
  mention: true,
  commit,
  foot: <PromptFoot props={props} />,
});

// ---------- 节拍 ----------

const BEAT_CONN: Record<string, string> = { entry: "上一步", trigger: "播完弹出", videoOut: "当待机画面", mention: "提到的设定", out: "播完去向" };
const VOICE_TONE: Record<LineVoiceState, ChipTone | undefined> = { done: "ok", stale: "warn", none: undefined, noVoice: "warn", running: "run", failed: "bad" };

/** 左右划换一拍;从屏幕边上起手的留给系统的返回 */
function useSwipe(step: (d: -1 | 1) => void) {
  const from = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches.length === 1 ? e.touches[0] : undefined;
      const inside = (e.target as HTMLElement).closest("video, input, textarea");
      from.current = t && !inside ? { x: t.clientX, y: t.clientY } : null;
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const t = e.changedTouches[0];
      const start = from.current;
      from.current = null;
      if (!t || !start) return;
      const d = swipeStep(start, { x: t.clientX, y: t.clientY }, window.innerWidth);
      if (d) step(d);
    },
  };
}

export function BeatPage({ beatId }: { beatId: string }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { shot, nav, gen } = phone;
  const index = shot.beats.findIndex((b) => b.id === beatId);
  const beat = shot.beats[index]!;
  const node: NodeRef = { kind: "beat", id: beatId };
  const t: OpTarget = { kind: "beat", beat: beatId };
  const [text, setText] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ kind: "menu" } | { kind: "lens" } | { kind: "gen" } | { kind: "port"; target: PortTarget } | null>(null);
  /** 还没写字的新一句:写了字才加进分镜 */
  const [draft, setDraft] = useState<{ id: string; speaker: string } | null>(null);
  const media = env.media.get(beatId);
  const target = { kind: "beat", beatId } as const;
  const busy = gen.busy(target);
  const stage = busy ? "busy" : beatStage(beat, media?.status);
  const chip = STAGE_CHIP[stage];
  const locked = env.lockReason !== null;
  const prompt = beatPromptProps(env, beat);
  const promptState = usePromptField(prompt);
  const groups = useConnections(node);
  const settings = gen.settings(beatId);
  const step = (d: -1 | 1) => {
    const next = shot.beats[index + d];
    if (next) nav.swap({ kind: "beat", id: next.id });
  };
  const swipe = useSwipe(step);

  const units = env.desk?.view ? unitsUnder(env.desk.view.units, l10nPrefix.beat(shot.id, beatId)) : [];
  const lineList = { kind: "lines" as const, beat: beatId };
  const lineField = (line: DialogueLine, isDraft: boolean): TextFieldSpec => {
    const lt: OpTarget = { kind: "line", beat: beatId, line: line.id };
    const key = `line:${beatId}/${line.id}/text`;
    return {
      key: `line:${line.id}`,
      name: line.speaker.replace(/^@/, "") || "台词",
      value: line.text,
      placeholder: "台词",
      maxLength: 2000,
      mention: true,
      speaker: { value: line.speaker, pick: (name) => (isDraft ? setDraft({ id: line.id, speaker: name }) : void setField(env, lt, "speaker", name)) },
      commit: (v) => {
        if (!v.trim()) return isDraft ? null : "台词不能空着，不要这一句就在详情里删掉它";
        if (isDraft) return env.change((view) => [insertOp(view, lineList, { id: line.id, speaker: line.speaker, text: v })], key);
        return setField(env, lt, "text", v, key);
      },
    };
  };
  const pending = draft && !beat.dialogue.some((l) => l.id === draft.id) ? draft : null;
  const main: TextFieldSpec[] = [
    { key: "description", name: "情节", value: beat.description, placeholder: "这一拍发生了什么；输入 @ 引用人物、场景、物品", maxLength: 2000, mention: true, commit: (v) => setField(env, t, "description", v) },
    ...beat.dialogue.map((l) => lineField(l, false)),
    ...(pending ? [lineField({ id: pending.id, speaker: pending.speaker, text: "" }, true)] : []),
    { key: "sfx", name: "音效", value: beat.sfx, placeholder: "如：雨声、远处的汽笛", maxLength: 500, commit: (v) => setField(env, t, "sfx", v) },
  ];
  const single: Record<string, TextFieldSpec> = {
    prompt: promptField(prompt, promptState.commit),
    lighting: { key: "lighting", name: "光影", value: beat.lighting, placeholder: "如：冷蓝月光从窗外斜进来", maxLength: 2000, commit: (v) => setField(env, t, "lighting", v) },
    cameraMoveNote: { key: "cameraMoveNote", name: "运镜补充", value: beat.cameraMoveNote ?? "", placeholder: "方向、节奏、对准谁，如：从门口缓缓推到她的手上", maxLength: 500, commit: (v) => setField(env, t, "cameraMoveNote", v.trim() ? v : undefined) },
  };
  const fields = env.desk ? unitFields(env, units) : text && single[text] ? [single[text]!] : main;

  const rows = beatRows(env, beat);
  const lensRows = rows.filter((r) => ["shotSize", "cameraMove", "durationMs"].includes(r.key));
  const lens: LowRow = {
    key: "lens",
    label: "镜头",
    value: `${beat.shotSize} · ${beat.cameraMove} · ${secs(beat.durationMs)} 秒`,
    conflict: lensRows.some((r) => r.conflict),
  };
  const row = (key: string) => rows.filter((r) => r.key === key);
  const lighting = row("lighting")[0]!;

  const run = () => {
    const block = gen.block(target);
    if (block) phone.notify(block);
    else gen.run(target);
  };
  const addLine = () => {
    const id = newContentId("line");
    setDraft({ id, speaker: beat.dialogue[beat.dialogue.length - 1]?.speaker ?? "旁白" });
    setText(`line:${id}`);
  };
  const voiceable = beat.dialogue.filter((l) => ["none", "stale", "failed"].includes(env.voice.stateOf(beatId, l).state) && env.voice.voiceOf(l.speaker));

  return (
    <>
      <TopBar back="回到分镜" onBack={nav.up} title={`第 ${index + 1} 拍`} sub={`${beat.shotSize} · ${secs(beat.durationMs)} 秒 · ${chip.text}`}>
        <IconButton icon="back" size={18} label="上一拍" disabled={index <= 0} onClick={() => step(-1)} />
        <span className="shp-count">
          {index + 1}/{shot.beats.length}
        </span>
        <IconButton icon="next" size={18} label="下一拍" disabled={index >= shot.beats.length - 1} onClick={() => step(1)} />
        <IconButton icon="more" label="更多" onClick={() => setSheet({ kind: "menu" })} />
      </TopBar>
      <PageBanners />
      <PageBody page={`beat:${beatId}`} {...swipe}>
        <Cover
          media={media}
          alt={`第 ${index + 1} 拍的画面`}
          empty={
            <>
              还没有画面
              {!locked && stage === "blank" && <small>先接首帧，或者直接生成视频</small>}
            </>
          }
        />
        {stage === "busy" && (
          <div className="shp-progress cover">
            <div className="shp-track" role="progressbar" aria-label="生成中">
              <i />
            </div>
            <p className="shp-note">关掉页面也会继续，好了会通知你</p>
          </div>
        )}
        <PortTiles beat={beat} media={media} disabled={env.desk !== null || locked} onOpen={(target) => setSheet({ kind: "port", target })} />
        {env.desk ? (
          <TranslationSect units={units} onEdit={setText} note="情节、提示词、镜位这些不用翻译，切回原文再改。" />
        ) : (
          <>
            <Sect title="情节">
              <OrConflict target={t} field="description" label="情节">
                <TextButton label="情节" value={beat.description} empty="这一拍发生了什么" disabled={locked} onClick={() => setText("description")} />
              </OrConflict>
              <FieldIssues field="description" />
            </Sect>
            <Sect
              title="对白与旁白"
              action={
                !locked && (
                  <button type="button" className="shp-link" onClick={addLine}>
                    加一句
                  </button>
                )
              }
            >
              {beat.dialogue.map((l, i) => (
                <LineCard key={l.id} beat={beat} line={l} index={i} onEdit={() => setText(`line:${l.id}`)} />
              ))}
              {beat.dialogue.length === 0 && <p className="shp-note">这一拍没有对白或旁白。</p>}
              <ListConflict beatId={beatId} />
              {env.voice.error && (
                <p className="shc-issue issue" role="alert">
                  {env.voice.error}
                  <button type="button" className="shp-link" onClick={env.voice.clearError}>
                    知道了
                  </button>
                </p>
              )}
              {!locked && voiceable.length > 1 && (
                <button type="button" className="shp-sm" disabled={env.voice.submitting} onClick={() => void env.voice.generate(voiceable.map((l) => ({ beatId, lineId: l.id })))}>
                  {env.voice.submitting ? "受理中…" : `给 ${voiceable.length} 句配音`}
                </button>
              )}
            </Sect>
            <Sect title="音效">
              <OrConflict target={t} field="sfx" label="音效">
                <TextButton label="音效" value={beat.sfx} disabled={locked} onClick={() => setText("sfx")} />
              </OrConflict>
              <p className="shp-note">写给视频模型看的。想放自己的声音文件，用「放一段声音」。</p>
              <div className="shp-list">
                <SettingRows bare rows={[...row("videoMuted"), ...row("sound")]} />
              </div>
            </Sect>
            <PromptSect props={prompt} onEdit={() => setText("prompt")} />
            <Sect title="设置">
              <div className="shp-list">
                <Row k={lens.label} v={lens.value} tone={lens.conflict ? "conflict" : undefined} disabled={locked} onClick={() => setSheet({ kind: "lens" })} />
                <SettingRows bare rows={row("transition")} />
                <Row k={lighting.label} v={lighting.value} tone={lighting.conflict ? "conflict" : undefined} disabled={locked} onClick={() => setText("lighting")} />
                <SettingRows bare rows={row("card")} />
              </div>
              <OrConflict target={t} field="lighting" label="光影">
                {null}
              </OrConflict>
              <FieldIssues field="card" />
            </Sect>
            <Sect title="连接">
              <ConnRows
                groups={groups}
                titles={BEAT_CONN}
                extra={(g) =>
                  g.key === "trigger"
                    ? {
                        v: locked ? "不弹选择" : "不弹选择，点一下加一张",
                        onClick: locked
                          ? undefined
                          : () => {
                              const id = phone.addChoice(beatId);
                              if (id) nav.open({ kind: "choice", id });
                            },
                      }
                    : undefined
                }
              />
            </Sect>
          </>
        )}
      </PageBody>
      {!env.desk && !locked && (
        <footer className="shp-foot">
          <button type="button" className={`shp-gen${settings?.blocked ? " warn" : ""}`} aria-haspopup="dialog" onClick={() => setSheet({ kind: "gen" })}>
            <span>{settings?.model ? [settings.blocked ? `${settings.model.label}（已下线）` : settings.model.label, settings.resolution].filter(Boolean).join(" · ") : gen.ready ? "还没有可用的模型" : "正在读模型…"}</span>
            {settings?.model && (
              <small>
                {settings.overridden ? "本拍单独设置" : "作品默认"} · {settings.estimate ? `约 ${genPoints(settings.estimate)}` : `${settings.durationSec} 秒`}
              </small>
            )}
          </button>
          <button type="button" className="shp-pri" disabled={stage === "busy"} onClick={run}>
            {stage === "busy" ? "生成中…" : stage === "ready" ? "重新生成" : "生成视频"}
          </button>
        </footer>
      )}
      {sheet?.kind === "menu" && <NodeMenu node={node} title={`第 ${index + 1} 拍`} onClose={() => setSheet(null)} />}
      {sheet?.kind === "lens" && (
        <LensSheet
          beat={beat}
          onClose={() => setSheet(null)}
          onNote={() => {
            setSheet(null);
            setText("cameraMoveNote");
          }}
        />
      )}
      {sheet?.kind === "gen" && <GenSheet beatId={beatId} promptChars={promptState.sent.length} onClose={() => setSheet(null)} />}
      {sheet?.kind === "port" && <PortSheet target={sheet.target} onClose={() => setSheet(null)} />}
      {text !== null && (
        <TextPage
          fields={fields}
          start={text}
          where={`第 ${index + 1} 拍`}
          onClose={() => {
            setText(null);
            setDraft(null);
          }}
        />
      )}
    </>
  );
}

/** 估价里只取点数那一段(原价写在弹出里) */
const genPoints = (e: { mpt: number }) => `${Number((e.mpt / 1000).toFixed(1))} 点`;

/** 对白的增删、顺序和别处撞上 */
function ListConflict({ beatId }: { beatId: string }) {
  const env = useEditorEnv();
  const t: OpTarget = { kind: "beat", beat: beatId };
  const c = conflictOf(env.conflicts, t, "@items:lines") ?? conflictOf(env.conflicts, t, "@order:lines");
  return c ? <PhoneConflict conflict={c} label="对白的增删和顺序" /> : null;
}

function PortTiles({ beat, media, disabled, onOpen }: { beat: Beat; media: BeatMedia | undefined; disabled: boolean; onOpen: (t: PortTarget) => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { shot, nav } = phone;
  const view = phone.ports.get(beat.id);
  const video = beatVideoState(beat).kind;
  const tiles = [
    ...(["first", "last", "refs"] as const).map((port) => {
      const srcs = srcsOf(shot, beat.id, port);
      const st = view?.[port];
      const src = srcs[0];
      const off = st?.enabled === false;
      const warn = Boolean(st && Object.keys(st.unusable).length > 0);
      return {
        port,
        name: port === "first" ? "首帧" : port === "last" ? "尾帧" : "参考",
        state: warn ? "用不上" : src ? (st?.idle ? "这次不用" : port === "refs" ? `${srcs.length} 张` : srcKind(shot, src)) : off ? "不支持" : "空",
        url: src ? env.board.images.urlOfSrc(src) : undefined,
        wired: Boolean(src),
        warn,
        // 首帧、尾帧接着 AI 图:直接到挑图那一页;别的从底部弹出
        open: src && port !== "refs" && "node" in src && srcKind(shot, src) === "AI" ? () => nav.open({ kind: "image", id: src.node }) : () => onOpen({ beat: beat.id, port }),
      };
    }),
    {
      port: "video" as const,
      name: "成片",
      state: video === "asset" ? "指定" : video === "none" ? "不放" : media?.videoUrl ? "自动" : "空",
      url: media?.videoUrl ? media.frameUrl : undefined,
      videoUrl: media?.videoUrl,
      wired: Boolean(media?.videoUrl),
      warn: false,
      open: () => onOpen({ beat: beat.id, port: "video" }),
    },
  ];
  return (
    <div className="shp-ports" role="group" aria-label="画面从哪来">
      {tiles.map((p) => (
        <button key={p.port} type="button" className="shp-port" disabled={disabled} onClick={p.open}>
          <span className={`shp-port-box${p.wired ? " on" : ""}${p.warn ? " warn" : ""}`}>
            {p.url ? (
              // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
              <img src={p.url} alt="" />
            ) : "videoUrl" in p && p.videoUrl ? (
              <video src={`${p.videoUrl}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
            ) : (
              <span aria-hidden>{p.wired ? "…" : "＋"}</span>
            )}
          </span>
          <span className="shp-port-name">
            <strong>{p.name}</strong> <span className="shp-dim">{p.state}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function LineCard({ beat, line, index, onEdit }: { beat: Beat; line: DialogueLine; index: number; onEdit: () => void }) {
  const env = useEditorEnv();
  const phone = usePhone();
  const [menu, setMenu] = useState(false);
  const t: OpTarget = { kind: "line", beat: beat.id, line: line.id };
  const list = { kind: "lines" as const, beat: beat.id };
  const voice = env.voice.stateOf(beat.id, line);
  const locked = env.lockReason !== null;
  const who = line.speaker.replace(/^@/, "");
  const canVoice = env.voice.voiceOf(line.speaker) !== null;
  const move = (d: -1 | 1) => {
    env.change((v) => [moveToIndexOp(v, list, line.id, index + d)]);
    setMenu(false);
  };
  return (
    <div className="shp-txt line">
      <span className="shp-hd">
        <span className="shp-who">{who}</span>
        <Chip tone={VOICE_TONE[voice.state]}>{voice.state === "stale" ? "要重新配音" : LINE_VOICE_LABEL[voice.state]}</Chip>
        <span className="shp-sp" />
        {line.voice && voice.state === "done" && <IconButton icon="play" size={16} label={`试听${who}这一句`} onClick={() => void env.voice.play(line.voice!.asset.assetId)} />}
        {!locked && <IconButton icon="more" size={18} label="这一句的更多操作" onClick={() => setMenu(true)} />}
      </span>
      {(["speaker", "text"] as const).map((f) => {
        const c = conflictOf(env.conflicts, t, f);
        return c ? <PhoneConflict key={f} conflict={c} label={f === "text" ? "台词" : "说话人"} /> : null;
      })}
      <button type="button" className="shp-line-text" disabled={locked} aria-label={`改台词：${line.text}`} onClick={onEdit}>
        {line.text}
      </button>
      <FieldIssues field="speaker" line={line.id} />
      <FieldIssues field="text" line={line.id} />
      {menu && (
        <Sheet title={who} onClose={() => setMenu(false)}>
          <div className="shp-list menu">
            <Row
              k="改台词或说话人"
              onClick={() => {
                setMenu(false);
                onEdit();
              }}
            />
            <Row
              k={line.voice ? "重新配音" : "配音"}
              v={canVoice ? undefined : "这位还没有音色"}
              disabled={!canVoice || voice.state === "running" || env.voice.submitting}
              onClick={() => {
                setMenu(false);
                void env.voice.generate([{ beatId: beat.id, lineId: line.id }]);
              }}
            />
            <Row k="往上挪一句" disabled={index === 0} onClick={() => move(-1)} />
            <Row k="往下挪一句" disabled={index >= beat.dialogue.length - 1} onClick={() => move(1)} />
            <ConfirmRow
              label="删除这一句"
              onConfirm={() => {
                setMenu(false);
                env.change((v) => [deleteOp(v, list, line.id)]);
                phone.notify("已删除这一句", true);
              }}
            />
          </div>
        </Sheet>
      )}
    </div>
  );
}

// ---------- 选择 ----------

export function ChoicePage({ choiceId }: { choiceId: string }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { shot, nav } = phone;
  const card = shot.choices.find((c) => c.id === choiceId)!;
  const t: OpTarget = { kind: "choice", choice: choiceId };
  const node: NodeRef = { kind: "choice", id: choiceId };
  const [text, setText] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ kind: "menu" | "anchor" } | { kind: "goto" | "effects" | "condition" | "option"; option: string } | null>(null);
  const locked = env.lockReason !== null;
  const anchorNo = shot.beats.findIndex((b) => b.id === card.anchorBeat) + 1;
  const units = env.desk?.view ? unitsUnder(env.desk.view.units, l10nPrefix.choice(shot.id, choiceId)) : [];
  const main: TextFieldSpec[] = [
    { key: "narration", name: "弹卡叙述", value: card.narration, placeholder: "如：雨夜巷口，你握紧了手中的信封……", maxLength: 2000, commit: (v) => setField(env, t, "narration", v) },
    ...card.options.map((o, i): TextFieldSpec => ({
      key: `option:${o.id}`,
      name: `选项 ${i + 1}`,
      value: o.label,
      placeholder: "游戏里按钮上的字",
      maxLength: 200,
      commit: (v) => (v.trim() ? setField(env, { kind: "option", choice: card.id, option: o.id }, "label", v) : "选项文案不能空着"),
    })),
  ];
  const rows = choiceRows(env, card);
  const media = env.media.get(card.anchorBeat);
  const option = sheet && "option" in sheet ? card.options.find((o) => o.id === sheet.option) : undefined;
  return (
    <>
      <TopBar back="回到分镜" onBack={nav.up} title="选择" sub={`${anchorNo > 0 ? `第 ${anchorNo} 拍播完弹出` : "接的拍不在了"} · ${card.options.length} 个选项`}>
        <IconButton icon="more" label="更多" onClick={() => setSheet({ kind: "menu" })} />
      </TopBar>
      <PageBanners />
      <PageBody page={`choice:${choiceId}`}>
        <ChoiceCover card={card} frameUrl={media?.frameUrl} />
        {env.desk ? (
          <TranslationSect units={units} onEdit={setText} note="去向、效果、条件不用翻译，切回原文再改。" />
        ) : (
          <>
            <Sect title="弹卡叙述">
              {env.issues
                .filter((i) => i.field === undefined)
                .map((i, n) => (
                  <p key={n} className={`shc-issue ${i.level}`}>
                    {i.message}
                  </p>
                ))}
              <OrConflict target={t} field="narration" label="弹卡叙述">
                <TextButton label="弹卡叙述" value={card.narration} disabled={locked} onClick={() => setText("narration")} />
              </OrConflict>
            </Sect>
            <Sect
              title="选项"
              action={
                !locked &&
                card.options.length < 4 && (
                  <button
                    type="button"
                    className="shp-link"
                    onClick={() => {
                      const id = freshOptionId();
                      const err = env.change((view) => [insertOp(view, { kind: "options", choice: card.id }, ChoiceOption.parse({ id, label: `选项${NUMBERS[card.options.length] ?? card.options.length + 1}` }))]);
                      if (!err) setText(`option:${id}`);
                    }}
                  >
                    加选项
                  </button>
                )
              }
            >
              {card.options.map((o, i) => (
                <OptionBox key={o.id} card={card} option={o} index={i} onText={() => setText(`option:${o.id}`)} onSheet={(kind) => setSheet({ kind, option: o.id })} />
              ))}
            </Sect>
            <Sect title="设置">
              <div className="shp-list">
                <Row k="弹出时机" v={rows.find((r) => r.key === "anchor")!.value} disabled={locked} onClick={() => setSheet({ kind: "anchor" })} />
                <SettingRows bare rows={rows.filter((r) => r.key !== "anchor")} />
              </div>
              <OrConflict target={t} field="anchorBeat" label="弹出时机" format={(v) => `第 ${shot.beats.findIndex((b) => b.id === v) + 1} 拍播完`}>
                {null}
              </OrConflict>
            </Sect>
          </>
        )}
      </PageBody>
      {sheet?.kind === "menu" && <NodeMenu node={node} title="选择" onClose={() => setSheet(null)} />}
      {sheet?.kind === "anchor" && <AnchorSheet card={card} onClose={() => setSheet(null)} />}
      {option && sheet?.kind === "goto" && <GotoSheet card={card} option={option} onClose={() => setSheet(null)} />}
      {option && sheet?.kind === "effects" && (
        <Sheet title="选了之后" done onClose={() => setSheet(null)}>
          <EffectListEditor effects={option.effects} variables={env.variables} entityName={env.entityName} onChange={(effects) => setField(env, { kind: "option", choice: card.id, option: option.id }, "effects", effects)} />
          {env.variables.length === 0 && <p className="shp-note">这部作品还没有变量，先到作品结构里声明。</p>}
        </Sheet>
      )}
      {option && sheet?.kind === "condition" && <ConditionSheet card={card} option={option} onClose={() => setSheet(null)} />}
      {option && sheet?.kind === "option" && (
        <OptionMenu
          card={card}
          option={option}
          onClose={() => setSheet(null)}
          onSheet={(kind) => setSheet({ kind, option: option.id })}
          onText={() => {
            setSheet(null);
            setText(`option:${option.id}`);
          }}
        />
      )}
      {text !== null && <TextPage fields={env.desk ? unitFields(env, units) : main} start={text} where="选择" onClose={() => setText(null)} />}
    </>
  );
}

/** 玩家看到的弹卡 */
function ChoiceCover({ card, frameUrl }: { card: ChoiceCard; frameUrl?: string }) {
  const env = useEditorEnv();
  const tr = (key: string, source: string) => (env.desk ? shownText(env.desk.unitOf.get(key), source).text : source);
  return (
    <div className="shp-cov choice" aria-label="玩家看到的样子">
      {/* eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image */}
      {frameUrl && <img src={frameUrl} alt="" />}
      {card.narration.trim() && <p>{tr(l10nKey.choiceNarration(env.shot.id, card.id), card.narration)}</p>}
      {card.options.map((o) => (
        <span key={o.id} className={o.condition ? "cond" : undefined}>
          {tr(l10nKey.optionLabel(env.shot.id, card.id, o.id), o.label)}
        </span>
      ))}
    </div>
  );
}

type OptionSheet = "goto" | "effects" | "condition" | "option";

function OptionBox({ card, option, index, onText, onSheet }: { card: ChoiceCard; option: ChoiceOption; index: number; onText: () => void; onSheet: (kind: OptionSheet) => void }) {
  const env = useEditorEnv();
  const locked = env.lockReason !== null;
  const t: OpTarget = { kind: "option", choice: card.id, option: option.id };
  const goto = option.goto ? (env.shots.find((s) => s.id === option.goto)?.title?.trim() || option.goto) : option.revisit ? "回到这张卡" : "顺序继续";
  const issues = env.issues.filter((i) => i.field === `options.${option.id}`);
  const clash = (field: string) => (conflictOf(env.conflicts, t, field) ? "conflict" : undefined);
  return (
    <>
      <OrConflict target={t} field="label" label={`选项 ${index + 1}`}>
        {null}
      </OrConflict>
      <div className="shp-list">
        <div className="shp-option-head">
          <button type="button" className="shp-li" disabled={locked} onClick={onText}>
            <span className="shp-option-no">{index + 1}</span>
            <strong>{option.label}</strong>
          </button>
          {!locked && <IconButton icon="more" size={18} label={`选项 ${index + 1} 的更多操作`} onClick={() => onSheet("option")} />}
        </div>
        <Row k={option.revisit ? "问完" : "去向"} v={goto} tone={clash("goto")} disabled={locked} onClick={() => onSheet("goto")} />
        {option.effects.length > 0 && <Row k="效果" v={option.effects.map((e) => effectText(e, env.entityName)).join("、")} tone={clash("effects")} disabled={locked} onClick={() => onSheet("effects")} />}
        {option.condition && <Row k="出现条件" v={conditionText(option.condition, env.entityName, env.project?.chapters ?? undefined)} tone={clash("condition")} disabled={locked} onClick={() => onSheet("condition")} />}
      </div>
      {issues.map((i, n) => (
        <p key={n} className={`shc-issue ${i.level}`}>
          {i.message}
        </p>
      ))}
    </>
  );
}

function OptionMenu({ card, option, onClose, onSheet, onText }: { card: ChoiceCard; option: ChoiceOption; onClose: () => void; onSheet: (kind: OptionSheet) => void; onText: () => void }) {
  const env = useEditorEnv();
  const t: OpTarget = { kind: "option", choice: card.id, option: option.id };
  return (
    <Sheet title={option.label} onClose={onClose}>
      <div className="shp-list menu">
        <Row k="改文案" onClick={onText} />
        <Row k="效果" v={option.effects.length ? `${option.effects.length} 条` : "没有，点一下加"} onClick={() => onSheet("effects")} />
        <Row k="出现条件" v={option.condition ? "有" : "总是可选，点一下加"} onClick={() => onSheet("condition")} />
        <Row k="问询" v={option.revisit ? "问完回到这张卡" : "关"} onClick={() => setField(env, t, "revisit", option.revisit ? undefined : true)} />
        <ConfirmRow
          label="删除这个选项"
          disabled={card.options.length <= 2 ? "至少要有两个选项" : null}
          onConfirm={() => {
            onClose();
            env.change((view) => [deleteOp(view, { kind: "options", choice: card.id }, option.id)]);
          }}
        />
      </div>
      <p className="shp-note">问询：问完回到这张卡，问过的不再显示。</p>
    </Sheet>
  );
}

function GotoSheet({ card, option, onClose }: { card: ChoiceCard; option: ChoiceOption; onClose: () => void }) {
  const env = useEditorEnv();
  const { nav } = usePhone();
  const t: OpTarget = { kind: "option", choice: card.id, option: option.id };
  const set = (goto: string | undefined) => {
    onClose();
    if (goto !== option.goto) setField(env, t, "goto", goto);
  };
  return (
    <Sheet title={`选「${option.label}」去哪里`} onClose={onClose}>
      <OrConflict target={t} field="goto" label="去向" format={(v) => (typeof v === "string" ? (env.shots.find((s) => s.id === v)?.title?.trim() || v) : "顺序继续")}>
        {option.goto && (
          <button
            type="button"
            className="shp-link start"
            onClick={() => {
              onClose();
              nav.open({ kind: "shot", id: option.goto! });
            }}
          >
            看看现在去的这一镜
          </button>
        )}
        <Opt on={!option.goto} title={option.revisit ? "不跳走" : "顺序继续"} note={option.revisit ? "问完回到这张卡" : "接着播下一拍，或者走剧情里的线"} onClick={() => set(undefined)} />
        {env.shots
          .filter((s) => s.id !== env.shot.id)
          .map((s) => (
            <Opt
              key={s.id}
              on={s.id === option.goto}
              thumb={
                <span className="shp-th small">
                  {/* eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image */}
                  {s.thumbUrl && <img src={s.thumbUrl} alt="" loading="lazy" />}
                </span>
              }
              title={s.title?.trim() || s.id}
              onClick={() => set(s.id)}
            />
          ))}
      </OrConflict>
    </Sheet>
  );
}

function ConditionSheet({ card, option, onClose }: { card: ChoiceCard; option: ChoiceOption; onClose: () => void }) {
  const env = useEditorEnv();
  const t: OpTarget = { kind: "option", choice: card.id, option: option.id };
  return (
    <Sheet title="什么时候出现" done onClose={onClose}>
      <ConditionEditor
        value={option.condition}
        variables={env.variables}
        entityName={env.entityName}
        chapters={env.project?.chapters ?? undefined}
        addPlaceholder="选择变量，满足时才可选…"
        removeTitle="移除条件（总是可选）"
        onChange={(condition) =>
          env.change(
            (view) => (condition ? [setOp(view, t, "condition", condition)] : [setOp(view, t, "condition", undefined), setOp(view, t, "lockedDisplay", undefined), setOp(view, t, "lockedHint", undefined)]),
            `option:${card.id}/${option.id}/condition`,
          )
        }
      />
      <p className="shp-note">不满足时置灰还是隐藏，在这一页的「锁定选项」里改。</p>
    </Sheet>
  );
}

function AnchorSheet({ card, onClose }: { card: ChoiceCard; onClose: () => void }) {
  const env = useEditorEnv();
  const { shot } = usePhone();
  return (
    <Sheet title="哪一拍播完弹出" onClose={onClose}>
      {shot.beats.map((b, i) => {
        const other = shot.choices.some((c) => c.id !== card.id && c.anchorBeat === b.id);
        return (
          <Opt
            key={b.id}
            on={b.id === card.anchorBeat}
            disabled={other}
            title={`第 ${i + 1} 拍`}
            note={other ? "已经接了别的选择" : b.description.trim() || b.shotSize}
            onClick={() => {
              onClose();
              if (b.id !== card.anchorBeat) setField(env, { kind: "choice", choice: card.id }, "anchorBeat", b.id);
            }}
          />
        );
      })}
    </Sheet>
  );
}

// ---------- 图片、视频 ----------

/** 图片页的 ⋯:换掉、断开、删除 */
function ImageMenu({ nodeId, title, onClose, onPort, onAssign }: { nodeId: string; title: string; onClose: () => void; onPort: (t: PortTarget) => void; onAssign: () => void }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const wires = portsOfNode(phone.shot, nodeId);
  const name = (p: (typeof wires)[number]) => ("beat" in p ? `第 ${phone.shot.beats.findIndex((b) => b.id === p.beat) + 1} 拍的${p.port === "first" ? "首帧" : p.port === "last" ? "尾帧" : "参考图"}` : "一张 AI 图的参考");
  return (
    <NodeMenu node={{ kind: "image", id: nodeId }} title={title} onClose={onClose}>
      {wires.map((p) => (
        <Row
          key={`cut:${"beat" in p ? p.beat : p.node}:${p.port}`}
          k={`从${name(p)}断开`}
          onClick={() => {
            env.change((v) => disconnectImageOps(v as ShotDoc, p, { node: nodeId }));
            onClose();
            phone.notify("断开了，这张图留在草稿里", true);
          }}
        />
      ))}
      {wires.filter((p) => "beat" in p && p.port !== "refs").map((p) => (
        <Row key={`swap:${"beat" in p ? p.beat : ""}:${p.port}`} k={`给${name(p)}换一张`} onClick={() => onPort(p)} />
      ))}
      <Row k={wires.length > 0 ? "再接到别的地方" : "接到…"} onClick={onAssign} />
    </NodeMenu>
  );
}

type ImageSheet = { kind: "menu" } | { kind: "assign" } | { kind: "port"; target: PortTarget } | null;

function ImageSheets({ nodeId, title, sheet, setSheet }: { nodeId: string; title: string; sheet: ImageSheet; setSheet: (s: ImageSheet) => void }) {
  if (sheet?.kind === "menu") return <ImageMenu nodeId={nodeId} title={title} onClose={() => setSheet(null)} onPort={(target) => setSheet({ kind: "port", target })} onAssign={() => setSheet({ kind: "assign" })} />;
  if (sheet?.kind === "assign") return <AssignSheet node={{ kind: "image", id: nodeId }} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "port") return <PortSheet target={sheet.target} onClose={() => setSheet(null)} />;
  return null;
}

export function ImageAiPage({ nodeId }: { nodeId: string }) {
  const ai = useImageAi(nodeId);
  return ai ? <ImageAiBody nodeId={nodeId} ai={ai} /> : null;
}

function ImageAiBody({ nodeId, ai }: { nodeId: string; ai: NonNullable<ReturnType<typeof useImageAi>> }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { shot, nav, gen } = phone;
  const [text, setText] = useState<string | null>(null);
  const [sheet, setSheet] = useState<ImageSheet>(null);
  const locked = env.lockReason !== null;
  const target = { kind: "node", nodeId } as const;
  const busy = gen.busy(target) || ai.state.status === "busy";
  const title = aiNodeTitle(shot, nodeId);
  const promptState = usePromptField(ai.prompt);
  const total = ai.rounds.length;
  const no = total - Math.min(ai.roundIndex, Math.max(0, total - 1));
  const row = (key: string) => ai.rows.filter((r) => r.key === key);
  const refs = row("refs")[0]!;
  const run = () => {
    const block = gen.block(target);
    if (block) phone.notify(block);
    else gen.run(target);
  };
  const again = busy ? "出图中…" : total > 0 ? "再生成一轮" : "生成一轮";
  return (
    <>
      <TopBar back="返回" onBack={nav.up} title={title} sub={`AI 图片 · ${ai.round ? `第 ${no} 轮 ${ai.round.candidates.length} 张` : AI_NODE_LABEL[ai.state.status]}`}>
        <IconButton icon="more" label="更多" onClick={() => setSheet({ kind: "menu" })} />
      </TopBar>
      <PageBanners />
      <PageBody page={`image:${nodeId}`}>
        <Cover media={{ frameUrl: ai.shown }} alt="挑中的图" empty={ai.state.status === "busy" || busy ? "出图中…" : ai.state.status === "failed" ? "这一轮没出来，再生成一轮" : "还没出图"} />
        {busy && (
          <div className="shp-progress cover">
            <div className="shp-track" role="progressbar" aria-label="出图中">
              <i />
            </div>
            <p className="shp-note">关掉页面也会继续，好了会通知你</p>
          </div>
        )}
        {ai.round && (
          <Sect
            title="点一张就用它"
            action={
              <span className="shp-rounds">
                {total > 1 && <IconButton icon="back" size={16} label="更早的一轮" disabled={ai.roundIndex >= total - 1} onClick={() => ai.setRoundIndex((i) => i + 1)} />}
                <span>
                  第 {no} 轮 / 共 {total} 轮
                </span>
                {total > 1 && <IconButton icon="next" size={16} label="更新的一轮" disabled={ai.roundIndex <= 0} onClick={() => ai.setRoundIndex((i) => i - 1)} />}
              </span>
            }
          >
            <div className="shp-cands">
              {ai.round.candidates.map((c, i) => {
                const ready = c.status === "ready" && c.url;
                const picked = c.id === ai.pickedId;
                return (
                  <button key={c.id} type="button" className={picked ? "on" : undefined} aria-pressed={picked} aria-label={`第 ${i + 1} 张`} disabled={!ready || locked} onClick={() => !picked && ai.pick(c.id)}>
                    {ready ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
                      <img src={c.url!} alt="" />
                    ) : (
                      <span>{c.status === "failed" ? "没出来" : "出图中"}</span>
                    )}
                    {picked && <Chip tone="run">正在用</Chip>}
                  </button>
                );
              })}
            </div>
          </Sect>
        )}
        <PromptSect props={ai.prompt} onEdit={() => setText("prompt")} />
        <Sect title="设置">
          <div className="shp-list">
            <SettingRows bare rows={row("owner")} />
            <Row k={refs.label} v={refs.value} disabled={locked} onClick={() => setSheet({ kind: "port", target: { node: nodeId, port: "refs" } })} />
            <SettingRows bare rows={[...row("count"), ...row("model")]} />
          </div>
        </Sect>
      </PageBody>
      <footer className="shp-foot">
        {!locked && (
          <button type="button" className={total > 0 ? "shp-sec grow" : "shp-pri grow"} disabled={busy} onClick={run}>
            {again}
          </button>
        )}
        {(total > 0 || locked) && (
          <button type="button" className={`shp-pri${locked ? " grow" : ""}`} onClick={nav.up}>
            完成
          </button>
        )}
      </footer>
      <ImageSheets nodeId={nodeId} title={title} sheet={sheet} setSheet={setSheet} />
      {text !== null && <TextPage fields={[promptField(ai.prompt, promptState.commit)]} start="prompt" where={title} onClose={() => setText(null)} />}
    </>
  );
}

export function ImageFilePage({ nodeId }: { nodeId: string }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const view = useImageFile(nodeId);
  const [sheet, setSheet] = useState<ImageSheet>(null);
  const groups = useConnections({ kind: "image", id: nodeId });
  if (!view) return null;
  const locked = env.lockReason !== null;
  const wired = portsOfNode(phone.shot, nodeId).length > 0;
  const title = view.file?.name ?? "图片";
  return (
    <>
      <TopBar back="返回" onBack={phone.nav.up} title={title} sub={wired ? "图片" : "图片 · 还没接上的草稿"}>
        <IconButton icon="more" label="更多" onClick={() => setSheet({ kind: "menu" })} />
      </TopBar>
      <PageBanners />
      <PageBody page={`image:${nodeId}`}>
        <div className="shp-cov whole">
          {view.url ? (
            // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
            <img src={view.url} alt={title} onLoad={(e) => view.setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
          ) : (
            <div className="shp-cov-empty">图读不到：素材可能删了，换一张</div>
          )}
        </div>
        <Sect title="详情">
          <SettingRows rows={view.rows} />
        </Sect>
        <Sect title="连接">
          <ConnRows groups={groups} titles={{ image: "接到" }} extra={() => ({ v: "还没接到哪里", onClick: locked ? undefined : () => setSheet({ kind: "assign" }) })} />
        </Sect>
      </PageBody>
      {!locked && (
        <footer className="shp-foot">
          <button type="button" className="shp-sec grow" onClick={() => phone.replaceImage(nodeId)}>
            换一张图
          </button>
          <button type="button" className="shp-pri" onClick={wired ? phone.nav.up : () => setSheet({ kind: "assign" })}>
            {wired ? "完成" : "接到…"}
          </button>
        </footer>
      )}
      <ImageSheets nodeId={nodeId} title={title} sheet={sheet} setSheet={setSheet} />
    </>
  );
}

export function VideoPage({ nodeId }: { nodeId: string }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const view = useVideoFile(nodeId);
  const [sheet, setSheet] = useState<"menu" | "assign" | null>(null);
  if (!view) return null;
  const locked = env.lockReason !== null;
  const title = view.file?.name ?? "视频";
  return (
    <>
      <TopBar back="返回" onBack={phone.nav.up} title={title} sub={view.beatNo > 0 ? `第 ${view.beatNo} 拍直接播它` : "视频 · 还没指定给哪一拍"}>
        <IconButton icon="more" label="更多" onClick={() => setSheet("menu")} />
      </TopBar>
      <PageBanners />
      <PageBody page={`video:${nodeId}`}>
        <div className="shp-cov whole">
          {view.url ? (
            <video
              src={view.url}
              controls
              playsInline
              preload="metadata"
              aria-label={title}
              onLoadedMetadata={(e) => view.setMeta({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight, sec: e.currentTarget.duration })}
            />
          ) : (
            <div className="shp-cov-empty">视频读不到：素材可能删了，换一段</div>
          )}
        </div>
        <Sect title="详情">
          <SettingRows rows={view.rows} />
        </Sect>
      </PageBody>
      {!locked && (
        <footer className="shp-foot">
          <button type="button" className="shp-sec grow" onClick={() => phone.replaceVideo(nodeId)}>
            换一段视频
          </button>
          <button type="button" className="shp-pri" onClick={view.beatNo > 0 ? phone.nav.up : () => setSheet("assign")}>
            {view.beatNo > 0 ? "完成" : "给一拍播"}
          </button>
        </footer>
      )}
      {sheet === "menu" && <NodeMenu node={{ kind: "video", id: nodeId }} title={title} onClose={() => setSheet(null)} />}
      {sheet === "assign" && <AssignSheet node={{ kind: "video", id: nodeId }} onClose={() => setSheet(null)} />}
    </>
  );
}

// ---------- 本镜属性 ----------

export function ShotPage() {
  const phone = usePhone();
  const env = useEditorEnv();
  const { shot, nav } = phone;
  const [text, setText] = useState<string | null>(null);
  const locked = env.lockReason !== null;
  const groups = useConnections({ kind: "shot", id: shot.id });
  const cover = useMemo(() => shot.beats.map((b) => env.media.get(b.id)).find((m) => m?.videoUrl || m?.frameUrl), [shot.beats, env.media]);
  const units = env.desk?.view ? shotOwnUnits(env.desk.view.units, shot.id) : [];
  const total = shot.beats.reduce((n, b) => n + b.durationMs, 0);
  const main: TextFieldSpec[] = [
    { key: "title", name: "名称", value: shot.title ?? "", placeholder: "分镜名称", maxLength: 100, commit: (v) => (v.trim() ? setField(env, SHOT, "title", v) : "名称不能空着") },
    { key: "intent", name: "导演意图", value: shot.intent, placeholder: "本镜要达成什么", maxLength: 2000, commit: (v) => setField(env, SHOT, "intent", v) },
    { key: "summary", name: "玩家看到的简介", value: shot.summary ?? "", placeholder: "一两句话告诉玩家这一幕发生了什么（剧情回廊里显示，可不填）", maxLength: 200, commit: (v) => setField(env, SHOT, "summary", v.trim() ? v : undefined) },
  ];
  return (
    <>
      <TopBar back="回到分镜" onBack={nav.up} title="本镜属性" sub={`${shot.beats.length} 拍 · ${secs(total)} 秒${env.endingTargets ? " · 结局" : ""}`} />
      <PageBanners />
      <PageBody page={`shot:${shot.id}`}>
        <Cover media={cover} alt="封面" empty="还没有画面" />
        {env.desk ? (
          <TranslationSect units={units} onEdit={setText} note="章节、配乐、效果不用翻译，切回原文再改。" />
        ) : (
          <>
            {main.map((f) => (
              <Sect key={f.key} title={f.name}>
                <OrConflict target={SHOT} field={f.key} label={f.name}>
                  <TextButton label={f.name} value={f.value} disabled={locked} onClick={() => setText(f.key)} />
                </OrConflict>
                <FieldIssues field={f.key} />
              </Sect>
            ))}
            <Sect title="设置">
              <SettingRows rows={shotRows(env)} />
            </Sect>
            <Sect title="连接">
              <ConnRows groups={groups} titles={{ in: "入口", out: "去向" }} extra={(g) => ({ v: g.key === "in" ? "没有分镜走到这一镜" : "这一镜之后没有去向" })} />
            </Sect>
          </>
        )}
      </PageBody>
      {text !== null && <TextPage fields={env.desk ? unitFields(env, units) : main} start={text} where="本镜属性" onClose={() => setText(null)} />}
    </>
  );
}
