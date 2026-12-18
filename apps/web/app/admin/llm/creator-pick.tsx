"use client";

/**
 * 文本模型「创作者可选」(分镜改版第 2B 期):开了的进分镜页「写提示词的模型」列表(GET /api/creator/text-models),
 * 说明写一句特点(60 字内),显示在创作者的模型卡片上。启用的文本模型各个 skill 都在用,不是每个都适合写提示词,所以要手动开。
 */
import type { LlmModelInfo } from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

export function CreatorPickEditor({ model }: { model: LlmModelInfo }) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      method="post"
      className="admin-inline-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        const form = new FormData(e.currentTarget);
        const note = String(form.get("creatorNote") ?? "").trim();
        try {
          await api.adminLlmModelCreator(model.id, { creatorSelectable: form.get("creatorSelectable") === "on", creatorNote: note || null });
          await Promise.all([qc.invalidateQueries({ queryKey: ["admin", "llm", "models"] }), qc.invalidateQueries({ queryKey: ["creator", "text-models"] })]);
        } catch (err) {
          setError(err instanceof Error ? err.message : "保存失败");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        <input name="creatorSelectable" type="checkbox" defaultChecked={model.creatorSelectable} /> 创作者可选（写提示词）
      </label>
      <label>
        说明 <input name="creatorNote" maxLength={60} defaultValue={model.creatorNote ?? ""} placeholder="一句特点，如：快、便宜" style={{ width: 180 }} />
      </label>
      <button disabled={busy}>保存</button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
