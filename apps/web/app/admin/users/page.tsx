"use client";

import { AdminUserCard, GENDER_LABELS, ROLE_LABELS, STATUS_LABELS } from "@/components/admin-user-card";
import { ListView, type ListViewColumn } from "@/components/list-view";
import { useAdminDeleteUser, useAdminUnlockUser, useAdminUsers } from "@actiwave/api/react";
import type { PublicUser } from "@actiwave/api";
import Link from "next/link";
import { useState } from "react";

const PAGE_SIZE = 10;

/** 管理端 · 用户管理:基于 ListView 模板的分页列表 */
export default function UserListPage() {
  const [page, setPage] = useState(1);
  const { data, isLoading, isError } = useAdminUsers(page, PAGE_SIZE);
  const deleteUser = useAdminDeleteUser();
  const unlockUser = useAdminUnlockUser();
  const [actionError, setActionError] = useState<string | null>(null);

  const remove = async (id: string, username: string) => {
    if (!window.confirm(`确定删除用户「${username}」？该操作不可恢复。`)) return;
    setActionError(null);
    try {
      await deleteUser.mutateAsync(id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "删除失败，请重试");
    }
  };

  /** 解锁(ADR-041 防爆破配套):清失败计数与锁定期 */
  const unlock = async (id: string) => {
    setActionError(null);
    try {
      await unlockUser.mutateAsync(id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "解锁失败，请重试");
    }
  };

  const columns: ListViewColumn<PublicUser>[] = [
    { key: "username", header: "用户名", render: (u) => u.username },
    { key: "nickname", header: "昵称", render: (u) => u.nickname },
    {
      key: "roles",
      header: "角色",
      render: (u) => u.roles.map((r) => ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r).join("、"),
    },
    {
      key: "status",
      header: "状态",
      render: (u) =>
        u.status === "locked" ? (
          <span className="status-pill locked" title={u.lockedUntil ? `锁至 ${new Date(u.lockedUntil).toLocaleString("zh-CN")}` : undefined}>
            {STATUS_LABELS[u.status]}
          </span>
        ) : (
          STATUS_LABELS[u.status]
        ),
    },
    { key: "gender", header: "性别", render: (u) => GENDER_LABELS[u.gender] },
    {
      key: "actions",
      header: "操作",
      align: "right",
      render: (u) => (
        <>
          {u.status === "locked" && (
            <button
              type="button"
              className="row-action"
              disabled={unlockUser.isPending}
              onClick={() => unlock(u.id)}
            >
              解锁
            </button>
          )}
          <Link className="row-action" href={`/admin/users/${u.id}`}>
            修改
          </Link>
          <button
            type="button"
            className="row-action danger"
            disabled={deleteUser.isPending}
            onClick={() => remove(u.id, u.username)}
          >
            删除
          </button>
        </>
      ),
    },
  ];

  const error = [isError ? "用户列表加载失败，请刷新重试" : null, actionError]
    .filter(Boolean)
    .join("; ");

  return (
    <ListView
      title="用户管理"
      toolbar={
        <Link className="button-link" href="/admin/users/new">
          新建用户
        </Link>
      }
      columns={columns}
      rows={data?.items}
      getRowKey={(u) => u.id}
      loading={isLoading}
      error={error || null}
      emptyText="暂无用户"
      total={data?.total}
      page={page}
      pageSize={PAGE_SIZE}
      onPageChange={setPage}
    />
  );
}
