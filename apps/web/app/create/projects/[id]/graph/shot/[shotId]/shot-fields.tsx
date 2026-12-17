"use client";

/**
 * 分镜里几处共用的字段编辑:变量效果列表(选项效果与进镜效果)、本镜配乐、结局基调选项。
 * 旧分镜页和新分镜页的编辑弹层都用它们;旧页面在第 2B 期删除后只剩弹层在用。
 */
import type { EndingTone, VarEffect, VariableDecl } from "@actiwave/dsl";
import { useCreatorAssetFiles } from "@actiwave/api/react";
import { AUDIO_ACCEPT, useAssetUploader } from "@/components/asset-upload";
import { Select } from "@/components/select";
import { varLabel, type EntityName } from "../../chapter-view";

/** 变量效果是否非法:引用未声明变量、add 用在非 number、值类型与声明不符(复合键寻址实体变量) */
export function effectsInvalid(effects: VarEffect[], variables: VariableDecl[]): boolean {
  return effects.some((e) => {
    const decl = variables.find(
      (v) => `${v.entity ?? ""}.${v.key}` === `${e.entity ?? ""}.${e.key}`,
    );
    return (
      !decl ||
      (e.op === "add" && decl.type !== "number") ||
      typeof e.value !== decl.type
    );
  });
}

/** 变量效果列表编辑(选项效果与进镜效果共用):@变量下拉 + 设为/增减 + 值 */
export function EffectListEditor({
  effects,
  variables,
  entityName,
  onChange,
}: {
  effects: VarEffect[];
  variables: VariableDecl[];
  entityName?: EntityName;
  onChange: (effects: VarEffect[]) => void;
}) {
  const patch = (index: number, next: Partial<VarEffect>) =>
    onChange(effects.map((fx, j) => (j === index ? { ...fx, ...next } : fx)));
  return (
    <>
      {effects.map((e, ei) => {
        // 键=复合锚 `${entity ?? ""}.${key}`:同名实体变量(gu.trust/shen.trust)各自可选可回显
        const fxId = `${e.entity ?? ""}.${e.key}`;
        const decl = variables.find((v) => `${v.entity ?? ""}.${v.key}` === fxId);
        return (
          <div key={ei} className="graph-panel-row choice-fx-row">
            <Select
              value={fxId}
              onChange={(pickedId) => {
                const picked = variables.find(
                  (v) => `${v.entity ?? ""}.${v.key}` === pickedId,
                );
                if (!picked) return;
                onChange(
                  effects.map((fx, j) => {
                    if (j !== ei) return fx;
                    const { entity: _old, ...rest } = fx;
                    return {
                      ...rest,
                      key: picked.key,
                      ...(picked.entity ? { entity: picked.entity } : {}),
                      value: picked.initial,
                    };
                  }),
                );
              }}
              options={variables.map((v) => ({
                value: `${v.entity ?? ""}.${v.key}`,
                label: `@${varLabel(v.entity, v.key, entityName)}(${v.type})`,
              }))}
            />
            <Select<"set" | "add">
              value={e.op}
              onChange={(op) => patch(ei, { op })}
              options={[
                { value: "set", label: "设为" },
                { value: "add", label: "增减" },
              ]}
            />
            <input
              className="choice-fx-value"
              type={decl?.type === "number" ? "number" : "text"}
              value={String(e.value)}
              onChange={(ev) => {
                const raw = ev.target.value;
                const value =
                  decl?.type === "number"
                    ? Number(raw)
                    : decl?.type === "boolean"
                      ? raw === "true"
                      : raw;
                patch(ei, { value });
              }}
            />
            <button
              type="button"
              className="graph-btn ghost"
              onClick={() => onChange(effects.filter((_, j) => j !== ei))}
            >
              ✕
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="graph-btn ghost"
        disabled={variables.length === 0}
        title={variables.length === 0 ? "先在作品设置里声明变量" : "加一条变量效果"}
        onClick={() => {
          const first = variables[0]!;
          onChange([
            ...effects,
            {
              key: first.key,
              ...(first.entity ? { entity: first.entity } : {}),
              op: first.type === "number" ? "add" : "set",
              value: first.initial,
            },
          ]);
        }}
      >
        ＠ 加变量效果
      </button>
    </>
  );
}

/**
 * 分镜 BGM(整改计划 1.1):从素材库的音频里选一首、上传新的、试听、清除。
 * 早期作品用 MP4 封装的配乐不在音频列表里,保留显示为「当前配乐」,可以照常清除或替换。
 */
export function ShotBgmField({
  projectId,
  value,
  onChange,
}: {
  projectId: string;
  value: string | null;
  onChange: (assetId: string | null) => void;
}) {
  const audio = useCreatorAssetFiles(projectId, "audio");
  const files = (audio.data?.files ?? []).filter((f) => f.url);
  const current = files.find((f) => f.assetId === value);
  const uploader = useAssetUploader({
    projectId,
    accept: AUDIO_ACCEPT,
    multiple: false,
    onUploaded: (uploaded) => {
      void audio.refetch();
      if (uploaded[0]) onChange(uploaded[0].assetId);
    },
  });
  return (
    <div className="graph-panel-field">
      本镜 BGM
      <Select
        value={value ?? ""}
        onChange={(v) => onChange(v || null)}
        options={[
          { value: "", label: "无（本镜静音）" },
          ...(value && !current ? [{ value, label: "当前配乐（早期视频封装）" }] : []),
          ...files.map((f) => ({ value: f.assetId, label: f.name })),
        ]}
      />
      {current?.url && (
        <audio className="shot-bgm-preview" src={current.url} controls preload="none" />
      )}
      <div className="graph-panel-actions">{uploader.button("上传音频", "graph-btn ghost")}</div>
      {uploader.error && <p className="form-error">{uploader.error}</p>}
      <p className="graph-panel-hint dim">
        支持 MP3、M4A、OGG,20MB 以内。循环播放；下一镜选同一首时不会重新起播，选「无」则进入该镜时停止。
      </p>
    </div>
  );
}

export const ENDING_TONE_OPTIONS: { value: EndingTone | "none"; label: string }[] = [
  { value: "none", label: "不设（用主题原色）" },
  { value: "good", label: "好结局" },
  { value: "neutral", label: "普通结局" },
  { value: "bad", label: "坏结局" },
];
