"use client";

import { ListView, type ListViewColumn } from "@/components/list-view";
import { ROLE_LABELS } from "@/components/admin-user-card";
import { HTTP_METHODS } from "@actiwave/api";
import type { RoleRule } from "@actiwave/api";
import {
  useAdminCreateRoleRule,
  useAdminDeleteRoleRule,
  useAdminRole,
  useAdminRoleRules,
  useAdminUpdateRoleRule,
} from "@actiwave/api/react";
import { ApiError } from "@actiwave/api/client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";

interface RuleFormValue {
  pattern: string;
  method: string;
  effect: "allow" | "deny";
}

const EMPTY_FORM: RuleFormValue = { pattern: "/api/", method: "GET", effect: "allow" };

const roleLabel = (key: string) => ROLE_LABELS[key as keyof typeof ROLE_LABELS] ?? key;

/** 管理端 · 角色路径规则:基于 ListView 模板,自有规则增删改查 + 继承规则只读展示 */
export default function RoleRulesPage() {
  const params = useParams<{ key: string }>();
  const key = typeof params?.key === "string" ? params.key : "";
  const { data: role, isError: roleError } = useAdminRole(key);
  const { data: view, isLoading, isError, refetch } = useAdminRoleRules(key);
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
  const startEdit = (rule: RoleRule) => {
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

  const columns: ListViewColumn<RoleRule>[] = [
    { key: "pattern", header: "路径", render: (r) => r.pattern },
    { key: "method", header: "方法", render: (r) => r.method },
    {
      key: "effect",
      header: "效果",
      render: (r) =>
        r.effect === "deny" ? (
          <span className="effect-deny">拒绝</span>
        ) : (
          <span className="effect-allow">允许</span>
        ),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      render: (r) => (
        <>
          <button type="button" className="row-action" onClick={() => startEdit(r)}>
            编辑
          </button>
          <button
            type="button"
            className="row-action danger"
            disabled={deleteRule.isPending}
            onClick={() => remove(r.id)}
          >
            删除
          </button>
        </>
      ),
    },
  ];

  const error = [
    roleError ? "角色不存在或加载失败" : null,
    isError ? "规则加载失败,请刷新重试" : null,
    actionError,
  ]
    .filter(Boolean)
    .join("; ");

  return (
    <ListView
      title={role ? `路径规则:${role.name}` : "路径规则"}
      toolbar={
        !formOpen && (
          <button type="button" className="button-link" onClick={startCreate}>
            新增规则
          </button>
        )
      }
      banner={
        <>
          <p className="back-link">
            <Link href="/admin/roles">← 返回角色列表</Link>
          </p>
          <p className="hint">
            命中 allow 放行,命中 deny 直接拒绝(deny 优先,慎用)。路径支持 *
            通配与 :param 段:API 如 /api/projects/*,页面如 /admin、/admin/*
            (ADR-012)。规则变更立即生效。
          </p>
          {formOpen && (
            <form onSubmit={save} noValidate className="rule-form">
              <label>
                路径(以 / 开头;API 或页面)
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
        </>
      }
      columns={columns}
      rows={view?.rules}
      getRowKey={(r) => r.id}
      loading={isLoading}
      error={error || null}
      emptyText="该角色暂无自有规则——未命中规则默认拒绝。"
      footer={<span className="hint">共 {view?.rules.length ?? 0} 条自有规则</span>}
      belowTable={
        view && view.inherited.length > 0 ? (
          <div className="inherited-rules">
            <p className="hint">
              有效规则还包含继承链上各级角色的自有规则(自近及远,deny 优先):
            </p>
            {view.inherited.map((block) => (
              <div key={block.key} className="inherited-block">
                <h2>
                  继承自「{roleLabel(block.key)}」({block.key})
                  <Link
                    className="row-action"
                    href={`/admin/roles/${block.key}/rules`}
                  >
                    维护
                  </Link>
                </h2>
                {block.rules.length > 0 ? (
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>路径</th>
                        <th>方法</th>
                        <th>效果</th>
                      </tr>
                    </thead>
                    <tbody>
                      {block.rules.map((rule: RoleRule) => (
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
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="hint">该角色无自有规则。</p>
                )}
              </div>
            ))}
          </div>
        ) : null
      }
    />
  );
}
