"use client";

/**
 * 本镜属性(分镜、结局共用,三栏 1040,方案「各节点的编辑器」):
 * - 主体:封面(第一个有画面的拍:有视频取视频第一帧,没有取首帧)、拍数与时长;
 * - 低频:所属章节、进入时效果;这一镜被当作结局时还有结局信息(基调、未达成提示、关键选择、结算、回响);配乐;
 * - 高频:导演意图、玩家看到的简介。名称在页头直接改。
 */
import type { Shot, ShotEcho } from "@actiwave/dsl";
import { setOp, type OpTarget } from "@actiwave/canvas-model";
import { Select } from "@/components/select";
import { shotOwnUnits } from "@/lib/localization";
import { ShotEchoPanel } from "./shot-echo-panel";
import { ENDING_TONE_OPTIONS, EffectListEditor, AudioField } from "./shot-fields";
import { LowList, type LowRow } from "@/components/editor-modal/parts";
import { Columns, Field, TextBox, TranslationSection, conflictOf, setField, useBuffer, useEditorEnv, type EditorEnv } from "./editor-kit";

const SHOT: OpTarget = { kind: "shot" };

export function ShotPropsEditor() {
  const env = useEditorEnv();
  const shot = env.shot;
  const units = env.desk?.view ? shotOwnUnits(env.desk.view.units, shot.id) : [];

  return (
    <Columns
      body={<ShotCover shot={shot} />}
      low={<LowList rows={shotRows(env)} />}
      translation={env.desk ? <TranslationSection units={units} /> : undefined}
      mid={
        <>
          <Field label="导演意图" target={SHOT} field="intent">
            <TextBox value={shot.intent} multiline rows={4} maxLength={2000} placeholder="本镜要达成什么" onCommit={(v) => setField(env, SHOT, "intent", v)} />
          </Field>
          <Field label="玩家看到的简介" target={SHOT} field="summary">
            <TextBox value={shot.summary ?? ""} multiline rows={3} maxLength={200} placeholder="一两句话告诉玩家这一幕发生了什么（剧情回廊里显示，可不填）" onCommit={(v) => setField(env, SHOT, "summary", v.trim() ? v : undefined)} />
          </Field>
        </>
      }
    />
  );
}

/** 本镜属性的低频设置(弹层左栏;手机版点一行从底部弹出同一个编辑) */
export function shotRows(env: EditorEnv): LowRow[] {
  const shot = env.shot;
  const chapters = env.project?.chapters ?? [];
  const chapterTitle = shot.chapter ? (chapters.find((c) => c.id === shot.chapter)?.title ?? null) : null;
  const has = (field: string) => env.issues.some((i) => i.field === field && i.level === "issue");
  const clash = (field: string) => conflictOf(env.conflicts, SHOT, field) !== undefined;
  const ending = shot.ending ?? {};
  const targets = env.endingTargets;
  const hintOptions = [
    { value: "", label: "不设" },
    ...(targets ?? []),
    ...(ending.hintShot && !targets?.some((t) => t.value === ending.hintShot) ? [{ value: ending.hintShot, label: `${ending.hintShot}（本线走不到或已没有选择卡）` }] : []),
  ];

  const low: LowRow[] = [];
  if (chapters.length > 0 || shot.chapter) {
    low.push({
      key: "chapter",
      label: "所属章节",
      value: chapterTitle ?? (shot.chapter ? `${shot.chapter}（章节不在了）` : "不分章"),
      conflict: clash("chapter"),
      editor: (
        <Field label="所属章节" target={SHOT} field="chapter">
          <Select
            value={shot.chapter ?? ""}
            ariaLabel="所属章节"
            options={[{ value: "", label: "不分章" }, ...chapters.map((c) => ({ value: c.id, label: c.title }))]}
            onChange={(v) => setField(env, SHOT, "chapter", v || undefined)}
          />
        </Field>
      ),
    });
  }
  low.push({
    key: "effects",
    label: "进入时效果",
    value: shot.effects.length ? `${shot.effects.length} 条` : "无",
    issue: has("effects"),
    conflict: clash("effects"),
    editor: (
      <Field label="进入本镜时" target={SHOT} field="effects">
        <EffectListEditor effects={shot.effects} variables={env.variables} entityName={env.entityName} onChange={(effects) => setField(env, SHOT, "effects", effects)} />
        <p className="shc-hint-text">玩家每次进入本镜都会按序执行这些效果，先于第 1 拍。</p>
      </Field>
    ),
  });
  if (targets) {
    low.push(
      {
        key: "ending.tone",
        label: "结局基调",
        value: ENDING_TONE_OPTIONS.find((o) => o.value === (ending.tone ?? "none"))?.label ?? "不设",
        conflict: clash("ending.tone"),
        editor: (
          <Field label="结局基调（决定结局页结局章的颜色）" target={SHOT} field="ending.tone">
            <Select value={ending.tone ?? "none"} ariaLabel="结局基调" options={ENDING_TONE_OPTIONS} onChange={(v) => setField(env, SHOT, "ending.tone", v === "none" ? undefined : v)} />
          </Field>
        ),
      },
      {
        key: "ending.hint",
        label: "未达成提示",
        value: ending.hint?.trim() || "不设",
        conflict: clash("ending.hint"),
        editor: (
          <Field label="结局提示（玩家还有没达成的结局时显示）" target={SHOT} field="ending.hint">
            <TextBox value={ending.hint ?? ""} maxLength={60} placeholder="如：若当时留在灯楼上，或许会看到不一样的灯火" onCommit={(v) => setField(env, SHOT, "ending.hint", v.trim() ? v : undefined)} />
          </Field>
        ),
      },
      {
        key: "ending.hintShot",
        label: "关键选择",
        value: ending.hintShot ? (hintOptions.find((o) => o.value === ending.hintShot)?.label ?? ending.hintShot) : "不设",
        issue: has("ending.hintShot"),
        conflict: clash("ending.hintShot"),
        editor: (
          <Field label="关键选择所在分镜（结局页「去关键选择处」跳到这里）" target={SHOT} field="ending.hintShot">
            <Select value={ending.hintShot ?? ""} ariaLabel="关键选择所在分镜" options={hintOptions} onChange={(v) => setField(env, SHOT, "ending.hintShot", v || undefined)} />
            <p className="shc-hint-text">候选只列本剧情线里从开始走得到、带选择卡的分镜。</p>
          </Field>
        ),
      },
    );
    if (chapterTitle) {
      low.push({
        key: "ending.recap",
        label: "结算",
        value: ending.recap === false ? "不出本章结算" : "出本章结算",
        conflict: clash("ending.recap"),
        editor: (
          <Field label="结算" target={SHOT} field="ending.recap">
            <label className="shc-check">
              <input type="checkbox" checked={ending.recap === false} onChange={(e) => setField(env, SHOT, "ending.recap", e.target.checked ? false : undefined)} />
              结局后不出本章结算（「{chapterTitle}」）
            </label>
          </Field>
        ),
      });
    }
    low.push({
      key: "echoes",
      label: "回响",
      value: shot.echoes?.length ? `${shot.echoes.length} 条` : "没有",
      issue: has("echoes"),
      conflict: clash("echoes"),
      editor: <EchoesField />,
    });
  }
  low.push({
    key: "bgm",
    label: "配乐",
    value: shot.bgm?.asset ? "有" : "无",
    conflict: clash("bgm"),
    editor: (
      <Field label="配乐" target={SHOT} field="bgm">
        <AudioField
          projectId={env.projectId}
          label="本镜 BGM"
          none="无（本镜没有配乐）"
          hint="支持 MP3、M4A、OGG，20MB 以内。循环播放；下一镜选同一首时不会重新起播，选「无」则进入该镜时停止。"
          value={shot.bgm?.asset?.assetId ?? null}
          onChange={(assetId) => {
            const { asset: _old, ...rest } = shot.bgm ?? {};
            const next = assetId ? { ...rest, asset: { assetId } } : rest;
            setField(env, SHOT, "bgm", Object.keys(next).length ? next : undefined);
          }}
        />
      </Field>
    ),
  });
  return low;
}

/** 封面:第一个有画面的拍(有视频取视频第一帧,没有取首帧) */
function ShotCover({ shot }: { shot: Shot }) {
  const env = useEditorEnv();
  const first = shot.beats.map((b) => env.media.get(b.id)).find((m) => m?.videoUrl || m?.frameUrl);
  const total = shot.beats.reduce((n, b) => n + b.durationMs, 0);
  return (
    <div className="shc-preview">
      {first?.videoUrl ? (
        <video className="shc-preview-media" src={`${first.videoUrl}#t=0.1`} preload="metadata" muted poster={first.frameUrl} />
      ) : first?.frameUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
        <img className="shc-preview-media" src={first.frameUrl} alt="封面" />
      ) : (
        <div className="shc-preview-empty">还没有画面</div>
      )}
      <p className="shc-preview-cap">
        {shot.beats.length} 拍 · {Number((total / 1000).toFixed(1))} 秒 · 封面取第一个有画面的拍
      </p>
    </div>
  );
}

/** 回响:打到一半的(台词还空着)只留在本地,写完整了才存 */
function EchoesField() {
  const env = useEditorEnv();
  const echoes = env.shot.echoes ?? [];
  const buf = useBuffer<ShotEcho[]>(echoes, (next) => {
    if (next.some((e) => !e.text.trim())) return "回响的台词写完才会保存";
    return setField(env, SHOT, "echoes", next.length ? next : undefined);
  });
  return (
    <Field label="回响" target={SHOT} field="echoes">
      <ShotEchoPanel
        projectId={env.projectId}
        shotSlug={env.shot.id}
        storyline={env.storyline}
        echoes={buf.local}
        dirty={!env.saved}
        entities={env.entities}
        onChange={buf.update}
        onApplyVoice={(index, voice) =>
          env.change((view) => {
            const list = view.echoes ?? [];
            if (!list[index]) return [];
            return [setOp(view, SHOT, "echoes", list.map((e, i) => (i === index ? { ...e, voice } : e)))];
          })
        }
      />
      {buf.error && <p className="shc-issue warning">{buf.error}</p>}
    </Field>
  );
}
