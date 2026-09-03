"use client";

import { ListView, type ListViewColumn } from "@/components/list-view";
import { useAdminRoles } from "@qianmu/api/react";
import type { RoleView } from "@qianmu/api";
import Link from "next/link";

/** 管理端 · 角色管理:只读列表 + 改显示名(key/权限为代码事实源,新增/删除不开放) */
export default function RoleListPage() {
  const { data, isLoading, isError } = useAdminRoles();

  const columns: ListViewColumn<RoleView>[] = [
    { key: "key", header: "标识", render: (r) => r.key },
    { key: "name", header: "名称", render: (r) => r.name },
    { key: "userCount", header: "用户数", render: (r) => r.userCount },
    {
      key: "rules",
      header: "路径规则",
      render: (r) =>
        r.rules.length > 0
          ? r.rules.map((x) => `${x.method} ${x.pattern}`).join("、")
          : "—",
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      render: (r) => (
        <Link className="row-action" href={`/admin/roles/${r.key}`}>
          改名
        </Link>
      ),
    },
  ];

  return (
    <ListView
      title="角色管理"
      toolbar={<span className="hint">角色由系统定义,新增/删除暂不开放</span>}
      columns={columns}
      rows={data}
      getRowKey={(r) => r.key}
      loading={isLoading}
      error={isError ? "角色列表加载失败,请刷新重试" : null}
      emptyText="暂无角色"
    />
  );
}
