"use client";

import { GENDER_LABELS, ROLE_LABELS, STATUS_LABELS } from "@/components/admin-user-card";
import { useAdminDeleteUser, useAdminUsers } from "@qianmu/api/react";
import Link from "next/link";
import { useState } from "react";
import { RequireRole } from "@/lib/auth-guards";

const PAGE_SIZE = 10;

/** 管理端 · 用户管理:分页列表 + 修改/删除入口,新建走独立页(复用编辑卡片) */
export default function AdminPage() {
  return (
    <RequireRole role="admin" areaName="平台管理">
      <UserList />
    </RequireRole>
  );
}

function UserList() {
  const [page, setPage] = useState(1);
  const { data, isLoading, isError } = useAdminUsers(page, PAGE_SIZE);
  const deleteUser = useAdminDeleteUser();
  const [actionError, setActionError] = useState<string | null>(null);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  const remove = async (id: string, username: string) => {
    if (!window.confirm(`确定删除用户「${username}」?该操作不可恢复。`)) return;
    setActionError(null);
    try {
      await deleteUser.mutateAsync(id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "删除失败,请重试");
    }
  };

  return (
    <main className="page">
      <div className="admin-bar">
        <h1>用户管理</h1>
        <Link className="button-link" href="/admin/users/new">
          新建用户
        </Link>
      </div>

      {isLoading && <p className="hint">加载中…</p>}
      {isError && <p className="form-error">用户列表加载失败,请刷新重试</p>}
      {actionError && <p className="form-error">{actionError}</p>}

      {data && (
        <>
          <table className="admin-table">
            <thead>
              <tr>
                <th>用户名</th>
                <th>昵称</th>
                <th>角色</th>
                <th>状态</th>
                <th>性别</th>
                <th className="col-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((u) => (
                <tr key={u.id}>
                  <td>{u.username}</td>
                  <td>{u.nickname}</td>
                  <td>{u.roles.map((r) => ROLE_LABELS[r as keyof typeof ROLE_LABELS] ?? r).join("、")}</td>
                  <td>{STATUS_LABELS[u.status]}</td>
                  <td>{GENDER_LABELS[u.gender]}</td>
                  <td className="col-actions">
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
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.items.length === 0 && <p className="hint">暂无用户</p>}

          <div className="pager">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
            >
              上一页
            </button>
            <span className="hint">
              第 {page} / {totalPages} 页 · 共 {data.total} 人
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
            >
              下一页
            </button>
          </div>
        </>
      )}
    </main>
  );
}
