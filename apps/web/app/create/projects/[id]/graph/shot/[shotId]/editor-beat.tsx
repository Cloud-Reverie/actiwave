"use client";

/**
 * 节拍编辑器(三栏宽 1200,方案「各节点的编辑器」):
 * - 主体:预览,有视频播视频,没有就显示首帧;
 * - 低频:时长、镜位、运镜(含补充)、过渡、视频原声、放一段声音、光影、题卡;
 * - 高频:情节;对白与旁白逐句列出配音状态(加一句、全部配音);音效。
 * - 视频提示词:就是这次发给视频模型的原文(提示词编辑器,第 2B 期,editor-prompt.tsx)。
 * 页脚的主操作是「生成视频」(页面负责请求和生成前的确认),左边是本拍生成设置的摘要。
 */
import { useEffect, useState } from "react";
import { BeatTransition, CameraMove, ShotSize, l10nPrefix, newContentId, type Beat, type DialogueLine } from "@actiwave/dsl";
import { beatVideoPromptOf, deleteOp, insertOp, moveToIndexOp, promptStaleSources, type OpTarget, type ShotDoc } from "@actiwave/canvas-model";
import { Select } from "@/components/select";
import { unitsUnder } from "@/lib/localization";
import { BEAT_STATUS_LABEL, type BeatMedia } from "./beat-media";
import { LowList, Section, type LowRow } from "@/components/editor-modal/parts";
import { Columns, ConflictBox, Field, FieldIssues, TextBox, TranslationSection, conflictOf, setField, useEditorEnv, type EditorEnv } from "./editor-kit";
import { PromptEditor, type PromptEditorProps } from "./editor-prompt";
import { AudioField } from "./shot-fields";
import { LINE_VOICE_LABEL } from "./use-voice-jobs";
import { Tabs } from "@/components/tabs";

export const TRANSITION_LABEL: Record<BeatTransition, string> = {
  fade: "淡入淡出",
  cut: "硬切",
  black: "黑场渐亮",
};

export const secs = (ms: number) => Number((ms / 1000).toFixed(1));

export function BeatEditor({ beatId }: { beatId: string }) {
  const env = useEditorEnv();
  const beat = env.shot.beats.find((b) => b.id === beatId);
  if (!beat) return <Columns body={<p className="shc-hint-text">这一拍已经不在了。</p>} />;
  const t: OpTarget = { kind: "beat", beat: beatId };
  const units = env.desk?.view ? unitsUnder(env.desk.view.units, l10nPrefix.beat(env.shot.id, beatId)) : [];

  return (
    <Columns
      body={<BeatPreview media={env.media.get(beatId)} muted={beat.videoMuted === true} />}
      low={<LowList rows={beatRows(env, beat)} />}
      translation={env.desk ? <TranslationSection units={units} /> : undefined}
      mid={
        <>
          <Field label="情节" target={t} field="description">
            <TextBox value={beat.description} multiline rows={4} mention maxLength={2000} placeholder="这一拍发生了什么；输入 @ 引用人物、场景、物品" onCommit={(v) => setField(env, t, "description", v)} />
          </Field>
          <LinesSection beat={beat} />
          <Field label="音效" target={t} field="sfx">
            <TextBox value={beat.sfx} maxLength={500} placeholder="如：雨声、远处的汽笛" onCommit={(v) => setField(env, t, "sfx", v)} />
            <p className="shc-hint-text">写给视频模型看的。想放自己的声音文件，用左边的「放一段声音」。</p>
          </Field>
          <VideoPromptSection beat={beat} />
        </>
      }
    />
  );
}

/** 节拍的低频设置(弹层左栏;手机版点一行从底部弹出同一个编辑) */
export function beatRows(env: EditorEnv, beat: Beat): LowRow[] {
  const beatId = beat.id;
  const t: OpTarget = { kind: "beat", beat: beatId };
  const has = (field: string) => env.issues.some((i) => i.field === field && i.level === "issue");
  const clash = (field: string) => conflictOf(env.conflicts, t, field) !== undefined;
  const characters = env.entities.filter((e) => e.type === "character");
  const cardName = beat.card ? (env.entityName(beat.card.entity) ?? beat.card.entity) : null;

  return [
    {
      key: "durationMs",
      label: "时长",
      value: `${secs(beat.durationMs)} 秒`,
      conflict: clash("durationMs"),
      editor: <DurationEditor beat={beat} />,
    },
    {
      key: "shotSize",
      label: "镜位",
      value: beat.shotSize,
      conflict: clash("shotSize"),
      editor: (
        <Field label="镜位" target={t} field="shotSize">
          <Select value={beat.shotSize} ariaLabel="镜位" options={ShotSize.options.map((v) => ({ value: v, label: v }))} onChange={(v) => setField(env, t, "shotSize", v)} />
        </Field>
      ),
    },
    {
      key: "cameraMove",
      label: "运镜",
      value: beat.cameraMoveNote ? `${beat.cameraMove} · ${beat.cameraMoveNote}` : beat.cameraMove,
      conflict: clash("cameraMove") || clash("cameraMoveNote"),
      editor: (
        <>
          <Field label="运镜" target={t} field="cameraMove">
            <Select value={beat.cameraMove} ariaLabel="运镜" options={CameraMove.options.map((v) => ({ value: v, label: v }))} onChange={(v) => setField(env, t, "cameraMove", v)} />
          </Field>
          <Field label="运镜补充" target={t} field="cameraMoveNote">
            <TextBox
              value={beat.cameraMoveNote ?? ""}
              maxLength={500}
              placeholder="方向、节奏、对准谁，如：从门口缓缓推到她的手上"
              onCommit={(v) => setField(env, t, "cameraMoveNote", v.trim() ? v : undefined)}
            />
          </Field>
        </>
      ),
    },
    {
      key: "transition",
      label: "过渡",
      value: TRANSITION_LABEL[beat.transition ?? "fade"],
      conflict: clash("transition"),
      editor: (
        <Field label="进入这一拍时的画面过渡" target={t} field="transition">
          <Tabs
            className="shc-seg"
            size="sm"
            label="过渡"
            value={beat.transition ?? "fade"}
            onChange={(v) => setField(env, t, "transition", v === "fade" ? undefined : v)}
            items={BeatTransition.options.map((v) => ({ value: v, label: TRANSITION_LABEL[v] }))}
          />
        </Field>
      ),
    },
    {
      key: "videoMuted",
      label: "视频原声",
      value: beat.videoMuted ? "关掉" : "播放",
      conflict: clash("videoMuted"),
      editor: (
        <Field label="视频自己的声音" target={t} field="videoMuted">
          <Tabs
            className="shc-seg"
            size="sm"
            label="视频原声"
            value={beat.videoMuted ? "off" : "on"}
            onChange={(v) => setField(env, t, "videoMuted", v === "off" ? true : undefined)}
            items={[
              { value: "on", label: "播放" },
              { value: "off", label: "关掉" },
            ]}
          />
          <p className="shc-hint-text">关掉后，视频里的人声和环境声都不响，台词按时长换句。配音、配乐和「放一段声音」照常。</p>
        </Field>
      ),
    },
    {
      key: "sound",
      label: "放一段声音",
      value: beat.sound ? "有" : "无",
      conflict: clash("sound"),
      editor: (
        <Field label="播到这一拍时响一遍" target={t} field="sound">
          <AudioField
            projectId={env.projectId}
            value={beat.sound?.assetId ?? null}
            onChange={(assetId) => setField(env, t, "sound", assetId ? { assetId } : undefined)}
            label="声音文件"
            none="无"
            hint="支持 MP3、M4A、OGG，20MB 以内，如翻纸声、关门声。从这一拍的画面出来时开始，只响一遍；没响完就换到下一拍时会停。"
          />
        </Field>
      ),
    },
    {
      key: "lighting",
      label: "光影",
      value: beat.lighting.trim() || "未写",
      conflict: clash("lighting"),
      editor: (
        <Field label="光影氛围" target={t} field="lighting">
          <TextBox value={beat.lighting} multiline rows={2} maxLength={2000} placeholder="如：冷蓝月光从窗外斜进来" onCommit={(v) => setField(env, t, "lighting", v)} />
        </Field>
      ),
    },
    {
      key: "card",
      label: "题卡",
      value: cardName ? (beat.card?.title ? `${cardName} · ${beat.card.title}` : cardName) : "不亮",
      issue: has("card"),
      conflict: clash("card"),
      editor: (
        <Field label="这一拍亮谁的人名题卡" target={t} field="card">
          <Select
            value={beat.card?.entity ?? ""}
            ariaLabel="题卡人物"
            options={[{ value: "", label: "不亮" }, ...characters.map((e) => ({ value: e.slug, label: e.name }))]}
            onChange={(v) => setField(env, t, "card", v ? { entity: v, ...(beat.card?.title ? { title: beat.card.title } : {}) } : undefined)}
          />
          {beat.card && (
            <TextBox
              value={beat.card.title ?? ""}
              maxLength={20}
              placeholder={characters.find((e) => e.slug === beat.card?.entity)?.player?.title ? `不填就用图鉴头衔：${characters.find((e) => e.slug === beat.card?.entity)!.player!.title}` : "这一刻的头衔（20 字内，可不填）"}
              onCommit={(v) => setField(env, t, "card", { entity: beat.card!.entity, ...(v.trim() ? { title: v.trim() } : {}) }, `beat:${beatId}/card/title`)}
            />
          )}
          <p className="shc-hint-text">每次播到这一拍都会亮出题卡，这位人物在这一拍不再自动亮出场卡。</p>
        </Field>
      ),
    },
  ];
}

/** 视频提示词:生成时发出去的就是这一段 */
function VideoPromptSection({ beat }: { beat: Beat }) {
  return <PromptEditor {...beatPromptProps(useEditorEnv(), beat)} />;
}

/** 视频提示词编辑器要的东西(弹层和手机版共用) */
export function beatPromptProps(env: EditorEnv, beat: Beat): PromptEditorProps {
  return {
    title: "视频提示词",
    target: { kind: "beat", beat: beat.id },
    field: "videoprompt",
    writeTarget: { kind: "beat", beatId: beat.id },
    value: beat.videoprompt,
    resolved: beatVideoPromptOf(beat, env.board.promptCtx),
    stale: promptStaleSources(beat.videoprompt, env.shot as ShotDoc, beat.id, env.board.promptCtx),
    limit: env.prompt.videoLimit(beat.id),
  };
}

function BeatPreview({ media, muted }: { media: BeatMedia | undefined; muted: boolean }) {
  return (
    <div className="shc-preview">
      {media?.videoUrl ? (
        <video className="shc-preview-media" src={media.videoUrl} muted={muted} controls playsInline preload="metadata" poster={media.frameUrl} />
      ) : media?.frameUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
        <img className="shc-preview-media" src={media.frameUrl} alt="首帧" />
      ) : (
        <div className="shc-preview-empty">还没有画面</div>
      )}
      <p className="shc-preview-cap">
        {BEAT_STATUS_LABEL[media?.status ?? "none"]} · 有视频播视频，没有就显示首帧
      </p>
    </div>
  );
}

function DurationEditor({ beat }: { beat: Beat }) {
  const env = useEditorEnv();
  const t: OpTarget = { kind: "beat", beat: beat.id };
  const setMs = (ms: number) => setField(env, t, "durationMs", Math.max(500, Math.min(60000, Math.round(ms))));
  return (
    <Field label="时长（秒）" target={t} field="durationMs">
      <div className="shc-stepper">
        <button type="button" aria-label="减 0.5 秒" onClick={() => setMs(beat.durationMs - 500)}>
          −
        </button>
        <TextBox
          value={String(secs(beat.durationMs))}
          ariaLabel="时长（秒）"
          onCommit={(v) => {
            // 打到一半(「2.」):先不发
            if (/^\d+\.$/.test(v.trim())) return null;
            const n = Number(v);
            if (!v.trim() || !Number.isFinite(n)) return "填一个数字，单位是秒";
            if (n < 0.5 || n > 60) return "时长在 0.5 到 60 秒之间";
            return setMs(n * 1000);
          }}
        />
        <button type="button" aria-label="加 0.5 秒" onClick={() => setMs(beat.durationMs + 500)}>
          ＋
        </button>
      </div>
    </Field>
  );
}

/** 对白与旁白:逐句改说话人和台词,配音状态、试听、配音;加一句先在本地,写了台词才加进分镜 */
function LinesSection({ beat }: { beat: Beat }) {
  const env = useEditorEnv();
  const [draft, setDraft] = useState<{ id: string; speaker: string } | null>(null);
  // 这一句已经加进分镜了:不再是草稿
  useEffect(() => {
    if (draft && beat.dialogue.some((l) => l.id === draft.id)) setDraft(null);
  }, [beat.dialogue, draft]);
  const todo = beat.dialogue.filter((l) => {
    const st = env.voice.stateOf(beat.id, l).state;
    return st === "none" || st === "stale" || st === "failed";
  }).filter((l) => env.voice.voiceOf(l.speaker));
  const listConflict = conflictOf(env.conflicts, { kind: "beat", beat: beat.id }, "@items:lines") ?? conflictOf(env.conflicts, { kind: "beat", beat: beat.id }, "@order:lines");
  return (
    <Section
      title="对白与旁白"
      aside={
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={todo.length === 0 || env.voice.submitting}
          title={todo.length === 0 ? "没有待配音的句子" : undefined}
          onClick={() => void env.voice.generate(todo.map((l) => ({ beatId: beat.id, lineId: l.id })))}
        >
          {env.voice.submitting ? "受理中…" : todo.length ? `全部配音（${todo.length}）` : "全部配音"}
        </button>
      }
    >
      <ol className="shc-lines">
        {beat.dialogue.map((line, i) => (
          <LineRow key={line.id} beatId={beat.id} line={line} index={i} count={beat.dialogue.length} />
        ))}
        {draft && !beat.dialogue.some((l) => l.id === draft.id) && (
          <LineRow
            key={draft.id}
            beatId={beat.id}
            line={{ id: draft.id, speaker: draft.speaker, text: "" }}
            index={beat.dialogue.length}
            count={beat.dialogue.length + 1}
            draft={{ setSpeaker: (speaker) => setDraft({ ...draft, speaker }), cancel: () => setDraft(null) }}
          />
        )}
      </ol>
      {beat.dialogue.length === 0 && !draft && <p className="shc-hint-text">这一拍没有对白或旁白。</p>}
      {listConflict && <ConflictBox conflict={listConflict} label="对白的增删和顺序" />}
      <div className="shc-row-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={draft !== null}
          onClick={() => setDraft({ id: newContentId("line"), speaker: beat.dialogue[beat.dialogue.length - 1]?.speaker ?? "旁白" })}
        >
          ＋ 加一句
        </button>
      </div>
      {env.voice.error && (
        <p className="shc-issue issue" role="alert">
          {env.voice.error}
          <button type="button" className="shc-link-btn" onClick={env.voice.clearError}>
            知道了
          </button>
        </p>
      )}
    </Section>
  );
}

function LineRow({
  beatId,
  line,
  index,
  count,
  draft,
}: {
  beatId: string;
  line: DialogueLine;
  index: number;
  count: number;
  /** 还没加进分镜的一句 */
  draft?: { setSpeaker: (speaker: string) => void; cancel: () => void };
}) {
  const env = useEditorEnv();
  const t: OpTarget = { kind: "line", beat: beatId, line: line.id };
  const list = { kind: "lines" as const, beat: beatId };
  const textKey = `line:${beatId}/${line.id}/text`;
  const voice = draft ? null : env.voice.stateOf(beatId, line);
  const canVoice = !draft && env.voice.voiceOf(line.speaker) !== null;
  return (
    <li className={`shc-line${draft ? " draft" : ""}`}>
      <div className="shc-line-head">
        <TextBox
          className="shc-line-speaker"
          value={line.speaker}
          mention
          maxLength={100}
          placeholder="说话人"
          onCommit={(v) => {
            if (!v.trim()) return "说话人不能空着，旁白就写「旁白」";
            if (draft) {
              draft.setSpeaker(v);
              return null;
            }
            return setField(env, t, "speaker", v);
          }}
        />
        {voice && (
          <span className={`shc-chip voice ${voice.state}`} title={voice.error}>
            {LINE_VOICE_LABEL[voice.state]}
          </span>
        )}
        <span className="shc-line-tools">
          {!draft && line.voice && voice?.state === "done" && (
            <button type="button" className="shc-link-btn" onClick={() => void env.voice.play(line.voice!.asset.assetId)}>
              ▶ 试听
            </button>
          )}
          {!draft && (
            <button
              type="button"
              className="shc-link-btn"
              disabled={!canVoice || voice?.state === "running" || env.voice.submitting}
              title={canVoice ? undefined : "这位还没有音色：人物在「人物与场景」里设，旁白在「编辑设定」的作品信息里设"}
              onClick={() => void env.voice.generate([{ beatId, lineId: line.id }])}
            >
              {line.voice ? "重做" : "配音"}
            </button>
          )}
          <button type="button" className="shc-icon-btn" aria-label="上移" disabled={draft !== undefined || index === 0} onClick={() => env.change((v) => [moveToIndexOp(v, list, line.id, index - 1)])}>
            ↑
          </button>
          <button type="button" className="shc-icon-btn" aria-label="下移" disabled={draft !== undefined || index >= count - 1} onClick={() => env.change((v) => [moveToIndexOp(v, list, line.id, index + 1)])}>
            ↓
          </button>
          <button
            type="button"
            className="shc-icon-btn"
            aria-label="删除这一句"
            onClick={() => (draft ? draft.cancel() : env.change((v) => [deleteOp(v, list, line.id)]))}
          >
            ✕
          </button>
        </span>
      </div>
      <TextBox
        value={line.text}
        multiline
        rows={2}
        mention
        maxLength={2000}
        placeholder="台词"
        onCommit={(v) => {
          if (!v.trim()) return draft ? null : "台词不能空着；不要这一句就点右上角的 ✕";
          if (draft) return env.change((view) => [insertOp(view, list, { id: line.id, speaker: line.speaker, text: v })], textKey);
          return setField(env, t, "text", v, textKey);
        }}
      />
      <FieldIssues field="speaker" line={line.id} />
      <FieldIssues field="text" line={line.id} />
      {(["speaker", "text"] as const).map((f) => {
        const c = conflictOf(env.conflicts, t, f);
        return c ? <ConflictBox key={f} conflict={c} label={f === "text" ? "台词" : "说话人"} /> : null;
      })}
    </li>
  );
}
