"use client";

import { useAdminCreateRoleRule, useAdminDeleteRoleRule, useAdminRole, useAdminRoleRules, useAdminUpdateRoleRule } from "@qianmu/api/react";
import { ApiError } from "@qianmu/api/client";
import { HTTP_METHODS } from "@qianmu/api";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";

interface RuleFormValue {
  pattern: string;
  method: string;
  effect: "allow" | "deny";
}

const EMPTY_FORM: RuleFormValue = { pattern: "/api/", method: "GET", effect: "allow" };

/** 管理端 · 角色路径规则:增删改查(变更即时生效于授权判定) */
export default function RoleRulesPage() {
  const params = useParams<{ key: string }>();
  const key = typeof params?.key === "string" ? params.key : "";
  const { data: role, isError: roleError } = useAdminRole(key);
  const { data: rules, isLoading, isError, refetch } = useAdminRoleRules(key);
  const createRule = useAdminCreateRoleRule();
  const updateRule = useAdminUpdateRoleRule();
  const deleteRule = useAdminDeleteRoleRule();

  // 编辑态:undefined=关闭,null=新增,字符串=编辑既有规则
  const [editingId, setEditingId] = useState<string | null | undefined>(undefined);
  const [form, setForm] = useState<RuleFormValue>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const formOpen = editingId !== undefined;

  const startCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  };
  const startEdit = (rule: { id: string; pattern: string; method: string; effect: "allow" | "deny" }) => {
    setEditingId(rule.id);
    setForm({ pattern: rule.pattern, method: rule.method, effect: rule.effect });
    setFormError(null);
  };
  const cancelForm = () => setEditingId(undefined);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    try {
      if (editingId === null) {
        await createRule.mutateAsync({ key, ...form });
      } else if (editingId) {
        await updateRule.mutateAsync({ key, ruleId: editingId, ...form });
      }
      setEditingId(undefined);
      await refetch();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "保存失败,请重试");
    }
  };

  const remove = async (ruleId: string) => {
    if (!window.confirm("确定删除该规则?删除立即影响授权判定。")) return;
    setActionError(null);
    try {
      await deleteRule.mutateAsync({ key, ruleId });
      await refetch();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "删除失败,请重试");
    }
  };

  if (roleError) {
    return (
      <main className="admin-content">
        <p className="form-error">角色不存在或加载失败</p>
      </main>
    );
  }

  return (
    <main className="admin-content">
      <p className="back-link">
        <Link href="/admin/roles">← 返回角色列表</Link>
      </p>
      <div className="admin-bar">
        <h1>路径规则{role ? `:${role.name}` : ""}</h1>
        {!formOpen && (
          <button type="button" className="button-link" onClick={startCreate}>
            新增规则
          </button>
        )}
      </div>
      <p className="hint">
        命中 allow 放行,命中 deny 直接拒绝(deny 优先,慎用)。路径以 /api/ 开头,支持 * 通配与 :param 段。规则变更立即生效。
      </p>

      {actionError && <p className="form-error">{actionError}</p>}

      {formOpen && (
        <form onSubmit={save} noValidate className="rule-form">
          <label>
            路径(以 /api/ 开头,支持 * 与 :param)
            <input
              value={form.pattern}
              onChange={(e) => setForm({ ...form, pattern: e.target.value })}
              placeholder="/api/projects/*"
              autoFocus
            />
          </label>
          <label>
            方法
            <select
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
            >
              {HTTP_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label>
            效果
            <select
              value={form.effect}
              onChange={(e) =>
                setForm({ ...form, effect: e.target.value as "allow" | "deny" })
              }
            >
              <option value="allow">允许(allow)</option>
              <option value="deny">拒绝(deny,优先于允许,慎用)</option>
            </select>
          </label>
          {formError && <p className="form-error">{formError}</p>}
          <div className="rule-form-actions">
            <button type="submit" disabled={createRule.isPending || updateRule.isPending}>
              {createRule.isPending || updateRule.isPending ? "保存中…" : "保存"}
            </button>
            <button type="button" className="ghost" onClick={cancelForm}>
              取消
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <p className="hint">加载中…</p>
      ) : isError ? (
        <p className="form-error">规则加载失败,请刷新重试</p>
      ) : rules && rules.length > 0 ? (
        <table className="admin-table">
          <thead>
            <tr>
              <th>路径</th>
              <th>方法</th>
              <th>效果</th>
              <th className="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={rule.id}>
                <td>{rule.pattern}</td>
                <td>{rule.method}</td>
                <td>
                  {rule.effect === "deny" ? (
                    <span className="effect-deny">拒绝</span>
                  ) : (
                    <span className="effect-allow">允许</span>
                  )}
                </td>
                <td className="col-actions">
                  <button
                    type="button"
                    className="row-action"
                    onClick={() => startEdit(rule)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="row-action danger"
                    disabled={deleteRule.isPending}
                    onClick={() => remove(rule.id)}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="hint">该角色暂无规则——未命中规则默认拒绝。</p>
      )}
    </main>
  );
}
