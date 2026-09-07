"use client";

import type { ReactNode } from "react";
import { Loading } from "@/components/loading";

/**
 * 列表页模板:标题栏 + 可滚动表格 + 底部固定页标。
 * 新列表页(审核队列等)喂 columns/rows 配置即可复用;
 * 操作列等自定义内容通过 render 闭包写在页面里,本组件不碰业务。
 */

export interface ListViewColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  align?: "left" | "right";
}

interface ListViewProps<T> {
  title: ReactNode;
  /** 标题栏右侧区域(新建按钮、筛选器等) */
  toolbar?: ReactNode;
  /** 标题栏与表格之间的通栏区(返回链接、说明文字、内联表单等) */
  banner?: ReactNode;
  columns: ListViewColumn<T>[];
  rows: readonly T[] | undefined;
  getRowKey: (row: T) => string;
  loading?: boolean;
  /** 行点击(如打开编辑面板);设置后行显示指针样式 */
  onRowClick?: (row: T) => void;
  /** 业务侧错误(加载失败 / 操作失败),多段时自行拼接 */
  error?: string | null;
  emptyText?: string;
  /** 提供分页三件套即渲染底部固定页标;不传则无页标 */
  total?: number;
  page?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  /** 不分页列表的底部信息条(如「共 N 条」),与页标同一样式钉在底部 */
  footer?: ReactNode;
  /** 表格下方的追加内容(如继承规则区),随表格一同滚动;加载中不渲染 */
  belowTable?: ReactNode;
}

export function ListView<T>({
  title,
  toolbar,
  banner,
  columns,
  rows,
  getRowKey,
  loading,
  onRowClick,
  error,
  emptyText = "暂无数据",
  total,
  page,
  pageSize,
  onPageChange,
  footer,
  belowTable,
}: ListViewProps<T>) {
  const showPager = total !== undefined && page !== undefined && pageSize !== undefined && onPageChange !== undefined;
  const totalPages = showPager ? Math.max(1, Math.ceil((total ?? 0) / (pageSize ?? 1))) : 1;
  const alignOf = (c: ListViewColumn<T>) => (c.align === "right" ? "right" : "left");

  return (
    <div className="list-view">
      <div className="admin-bar">
        <h1>{title}</h1>
        {toolbar && <div className="admin-toolbar">{toolbar}</div>}
      </div>

      {banner}

      {error && <p className="form-error">{error}</p>}

      <div className="admin-fill list-scroll">
        {loading && rows === undefined ? (
          // 初次加载(尚无数据):与守卫阶段同一页面级居中位置,避免 loading 从中间跳到表格区
          <Loading />
        ) : loading ? (
          // 已有数据的重取(如删除后刷新):表格区局部提示
          <Loading inline />
        ) : rows && rows.length > 0 ? (
          <table className="admin-table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} style={{ textAlign: alignOf(c) }}>
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={getRowKey(row)}
                  className={onRowClick ? "row-clickable" : undefined}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((c) => (
                    <td key={c.key} style={{ textAlign: alignOf(c) }}>
                      {c.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="hint">{emptyText}</p>
        )}
        {!loading && belowTable}
      </div>

      {showPager ? (
        <div className="list-pager">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1}
          >
            上一页
          </button>
          <span className="hint">
            第 {page} / {totalPages} 页 · 共 {total} 条
          </span>
          <button
            type="button"
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            disabled={page >= totalPages}
          >
            下一页
          </button>
        </div>
      ) : (
        footer && <div className="list-pager">{footer}</div>
      )}
    </div>
  );
}
