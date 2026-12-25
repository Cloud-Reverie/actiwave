"use client";

/** 「添加」:选好是哪一类、起个名字就建好,其余的在页面上接着填 */
import { useState, type FormEvent } from "react";
import { useCreatorCodexCreate } from "@actiwave/api/react";
import { Modal } from "@/components/modal";
import { Tabs } from "@/components/tabs";
import { ENTITY_TYPES, TYPE_LABEL, type EntityType } from "@/lib/entity-look";
import { PROFILE_FIELD } from "./entity-fields";

export function CreateEntity({ projectId, type: initial, onClose, onCreated }: { projectId: string; type: EntityType; onClose: () => void; onCreated: (type: EntityType, slug: string) => void }) {
  const create = useCreatorCodexCreate();
  const [type, setType] = useState<EntityType>(initial);
  const [name, setName] = useState("");
  const [profile, setProfile] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || create.isPending) return;
    try {
      const made = await create.mutateAsync({ id: projectId, type, name: name.trim(), ...(profile.trim() ? { profile: profile.trim() } : {}) });
      onCreated(type, made.slug);
    } catch {
      /* 错误写在表单里,可以改了再试 */
    }
  };
  return (
    <Modal title={`添加${type === "custom" ? "设定" : TYPE_LABEL[type]}`} onClose={onClose} width={460}>
      <form className="cast-create" onSubmit={(e) => void submit(e)}>
        <Tabs stretch label="哪一类" value={type} onChange={setType} items={ENTITY_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))} />
        <label className="cast-field">
          <span className="cast-field-name">名字</span>
          <input type="text" autoFocus value={name} maxLength={100} placeholder={{ character: "例：林小满", scene: "例：旧巷十三号", item: "例：没有面单的包裹", custom: "例：零点规则" }[type]} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="cast-field">
          <span className="cast-field-name">简介（可以先空着）</span>
          <textarea rows={4} value={profile} maxLength={PROFILE_FIELD.max} placeholder={PROFILE_FIELD.placeholder[type]} onChange={(e) => setProfile(e.target.value)} />
        </label>
        {create.error && (
          <p className="form-error" role="alert">
            {create.error.message}
          </p>
        )}
        <div className="batch-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim() || create.isPending}>
            {create.isPending ? "正在添加…" : "添加"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
