"use client";

import { ROLE_LABELS } from "@/components/admin-user-card";
import { ListView, type ListViewColumn } from "@/components/list-view";
import { useAdminDeleteRole, useAdminRoles } from "@actiwave/api/react";
import type { RoleView } from "@actiwave/api";
import Link from "next/link";
import { useState } from "react";

/** 管理端 · 角色管理:动态 RBAC 列表(新建/改名/删除 + 规则管理入口) */
export default function RoleListPage() {
  const { data, isLoading, isError } = useAdminRoles();
  const deleteRole = useAdminDeleteRole();
  const [actionError, setActionError] = useState<string | null>(null);

  const remove = async (role: RoleView) => {
    if (role.isSystem) {
      setActionError("系统角色不可删除");
      return;
    }
    if (role.userCount > 0) {
      setActionError(`角色「${role.name}」仍有 ${role.userCount} 个用户绑定,请先移除`);
      return;
    }
    if (!window.confirm(`确定删除角色「${role.name}」?其路径规则将一并删除。`)) return;
    setActionError(null);
    try {
      await deleteRole.mutateAsync(role.key);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "删除失败,请重试");
    }
  };

  const columns: ListViewColumn<RoleView>[] = [
    { key: "key", header: "标识", render: (r) => r.key },
    {
      key: "name",
      header: "名称",
      render: (r) => ROLE_LABELS[r.key as keyof typeof ROLE_LABELS] ?? r.name,
    },
    { key: "userCount", header: "用户数", render: (r) => r.userCount },
    {
      key: "type",
      header: "类型",
      render: (r) => (r.isSystem ? "系统" : "自定义"),
    },
    {
      key: "inherits",
      header: "继承自",
      render: (r) => (r.inherits.length > 0 ? r.inherits.join("、") : "—"),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      render: (r) => (
        <>
          <Link className="row-action" href={`/admin/roles/${r.key}/rules`}>
            规则
          </Link>
          <Link className="row-action" href={`/admin/roles/${r.key}`}>
            编辑
          </Link>
          <button
            type="button"
            className="row-action danger"
            disabled={deleteRole.isPending || r.isSystem || r.userCount > 0}
            title={
              r.isSystem
                ? "系统角色不可删除"
                : r.userCount > 0
                  ? "仍有用户绑定"
                  : "删除角色"
            }
            onClick={() => remove(r)}
          >
            删除
          </button>
        </>
      ),
    },
  ];

  const error = [isError ? "角色列表加载失败,请刷新重试" : null, actionError]
    .filter(Boolean)
    .join("; ");

  return (
    <ListView
      title="角色管理"
      toolbar={
        <Link className="button-link" href="/admin/roles/new">
          新建角色
        </Link>
      }
      columns={columns}
      rows={data}
      getRowKey={(r) => r.key}
      loading={isLoading}
      error={error || null}
      emptyText="暂无角色"
      footer={<span className="hint">共 {data?.length ?? 0} 条 · 角色为小集合,全量展示不分页</span>}
    />
  );
}
