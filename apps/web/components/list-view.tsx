"use client";

import type { ReactNode } from "react";
import { Loading } from "@/components/loading";
import { Select } from "@/components/select";
import { ContentCard } from "./content-card";

/**
 * 列表页模板(双形态):标题栏 + 可滚动内容区 + 底部固定页标。
 * 共享壳 ListShell(Abs 层:标题栏/toolbar/banner/error/loading/空态/分页条),
 * 两个对外形态:ListView(表格行,columns/rows 配置)与 CardListView(卡片栅格,renderCard/cardSize)。
 * 操作列/卡片内容通过 render 闭包写在页面里,本组件不碰业务。
 */

export interface ListViewColumn<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  align?: "left" | "right";
}

/** 分页 + 每页条数切换(两种形态共用;pageSize 切换器仅在传 onPageSizeChange 时出现) */
interface PagerProps {
  total?: number;
  page?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  pageSizeOptions?: number[];
  onPageSizeChange?: (size: number) => void;
  /** 不分页列表的底部信息条(如「共 N 条」),与页标同一样式钉在底部 */
  footer?: ReactNode;
}

export function ListPager({
  total,
  page,
  pageSize,
  onPageChange,
  pageSizeOptions,
  onPageSizeChange,
  footer,
}: PagerProps) {
  const showPager =
    total !== undefined &&
    page !== undefined &&
    pageSize !== undefined &&
    onPageChange !== undefined;
  const totalPages = showPager
    ? Math.max(1, Math.ceil((total ?? 0) / (pageSize ?? 1)))
    : 1;
  // 不管每页几条都只有一页时,分页条没有用,不显示(UI 巡检 2026-12)
  const singlePage =
    showPager && totalPages <= 1 && (total ?? 0) <= Math.min(pageSize, ...(pageSizeOptions ?? []));
  if ((!showPager || singlePage) && !footer) return null;
  if (singlePage) return <div className="list-pager">{footer}</div>;
  return (
    <div className="list-pager">
      {showPager ? (
        <>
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
          {onPageSizeChange && (
            <label className="pager-size">
              每页
              <Select
                value={String(pageSize)}
                onChange={(v) => onPageSizeChange(Number(v))}
                options={(pageSizeOptions ?? [10, 20, 50]).map((n) => ({
                  value: String(n),
                  label: String(n),
                }))}
              />
              条
            </label>
          )}
        </>
      ) : (
        footer
      )}
    </div>
  );
}

/** 共享壳:标题栏/toolbar/banner/error + 滚动内容区 + 分页条(内容区由形态组件渲染) */
export function ListShell({
  title,
  toolbar,
  banner,
  error,
  loading,
  isEmpty,
  emptyText,
  children,
  lead,
  below,
  pager,
}: {
  title: ReactNode;
  toolbar?: ReactNode;
  banner?: ReactNode;
  error?: string | null;
  loading?: boolean;
  isEmpty: boolean;
  emptyText: ReactNode;
  /** 滚动内容(表格或卡片栅格);loading/空态由壳统一处理 */
  children: ReactNode;
  /** 列表上方、跟着列表一起滚动的内容 */
  lead?: ReactNode;
  /** 内容区下方追加(行形态的 belowTable;空态也渲染,加载中不渲染) */
  below?: ReactNode;
  pager: ReactNode;
}) {
  return (
    <div className="list-view">
      <div className="list-heading">
        <div className="admin-bar">
          <h1>{title}</h1>
          {toolbar && <div className="admin-toolbar">{toolbar}</div>}
        </div>

        {banner}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>

      <div
        className="admin-fill list-scroll"
        tabIndex={0}
        aria-label="列表内容"
        aria-busy={loading || undefined}
      >
        {loading && isEmpty ? (
          // 初次加载(尚无数据):与守卫阶段同一页面级居中位置,避免 loading 从中间跳到表格区
          <Loading />
        ) : isEmpty ? (
          <>
            <div className="list-state">
              {error ? "暂时无法读取内容，请重试。" : emptyText}
            </div>
            {below}
          </>
        ) : (
          <>
            {loading && (
              <p className="list-refreshing" role="status">
                正在更新…
              </p>
            )}
            {lead}
            {children}
            {below}
          </>
        )}
      </div>

      {pager}
    </div>
  );
}

interface ListViewProps<T> extends PagerProps {
  title: ReactNode;
  /** 标题栏右侧区域(新建按钮、筛选器等) */
  toolbar?: ReactNode;
  /** 标题栏与表格之间的通栏区(返回链接、说明文字、内联表单等) */
  banner?: ReactNode;
  /** 列表上方、跟着列表一起滚动的内容 */
  lead?: ReactNode;
  columns: ListViewColumn<T>[];
  rows: readonly T[] | undefined;
  getRowKey: (row: T) => string;
  loading?: boolean;
  /** 行点击(如打开编辑面板);设置后行显示指针样式 */
  onRowClick?: (row: T) => void;
  /** 业务侧错误(加载失败 / 操作失败),多段时自行拼接 */
  error?: string | null;
  /** 空态文案(可含链接等 ReactNode) */
  emptyText?: ReactNode;
  /** 表格下方的追加内容(如继承规则区),随表格一同滚动;加载中不渲染 */
  belowTable?: ReactNode;
}

/** 行形态:可滚动表格(既有列表页全部沿用,签名不变) */
export function ListView<T>({
  title,
  toolbar,
  banner,
  lead,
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
  pageSizeOptions,
  onPageSizeChange,
  footer,
  belowTable,
}: ListViewProps<T>) {
  const alignOf = (c: ListViewColumn<T>) =>
    c.align === "right" ? "right" : "left";
  const isEmpty = !rows || rows.length === 0;

  return (
    <ListShell
      title={title}
      toolbar={toolbar}
      banner={banner}
      lead={lead}
      error={error}
      loading={loading}
      isEmpty={isEmpty}
      emptyText={emptyText}
      pager={
        <ListPager
          total={total}
          page={page}
          pageSize={pageSize}
          onPageChange={onPageChange}
          pageSizeOptions={pageSizeOptions}
          onPageSizeChange={onPageSizeChange}
          footer={footer}
        />
      }
      below={belowTable}
    >
      {rows && (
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
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (
                          e.target === e.currentTarget &&
                          (e.key === "Enter" || e.key === " ")
                        ) {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    style={{ textAlign: alignOf(c) }}
                    // 手机竖屏表格改卡片时,每格前显示列名(ADR-052)
                    data-label={typeof c.header === "string" ? c.header : undefined}
                  >
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </ListShell>
  );
}

export type CardSize = "lg" | "md" | "sm";

interface CardListViewProps<T> extends PagerProps {
  title: ReactNode;
  toolbar?: ReactNode;
  banner?: ReactNode;
  /** 列表上方、跟着列表一起滚动的内容 */
  lead?: ReactNode;
  /** 卡片内容(封面/标题/角标等;整卡外壳与点击由组件提供) */
  renderCard: (item: T) => ReactNode;
  items: readonly T[] | undefined;
  getItemKey: (item: T) => string;
  /** 卡片规格:lg/md/sm 对应栅格最小宽度(固定卡宽按行自动换行,容器不横向滚动) */
  cardSize?: CardSize;
  loading?: boolean;
  /** 整卡点击;卡片内的按钮等交互元素自行 stopPropagation */
  onCardClick?: (item: T) => void;
  error?: string | null;
  /** 空态文案(可含链接等 ReactNode) */
  emptyText?: ReactNode;
}

/** 卡片形态:响应式栅格(repeat(auto-fill, minmax(Npx, 1fr)),按行换行) */
export function CardListView<T>({
  title,
  toolbar,
  banner,
  lead,
  renderCard,
  items,
  getItemKey,
  cardSize = "md",
  loading,
  onCardClick,
  error,
  emptyText = "暂无数据",
  total,
  page,
  pageSize,
  onPageChange,
  pageSizeOptions,
  onPageSizeChange,
  footer,
}: CardListViewProps<T>) {
  const isEmpty = !items || items.length === 0;

  return (
    <ListShell
      title={title}
      toolbar={toolbar}
      banner={banner}
      lead={lead}
      error={error}
      loading={loading}
      isEmpty={isEmpty}
      emptyText={emptyText}
      pager={
        <ListPager
          total={total}
          page={page}
          pageSize={pageSize}
          onPageChange={onPageChange}
          pageSizeOptions={pageSizeOptions}
          onPageSizeChange={onPageSizeChange}
          footer={footer}
        />
      }
    >
      {items && (
        <div className={`card-grid size-${cardSize}`}>
          {items.map((item) => (
            <ContentCard
              key={getItemKey(item)}
              className={`proj-card${onCardClick ? " clickable" : ""}`}
              onClick={onCardClick ? () => onCardClick(item) : undefined}
              tabIndex={onCardClick ? 0 : undefined}
              onKeyDown={
                onCardClick
                  ? (e) => {
                      if (
                        e.target === e.currentTarget &&
                        (e.key === "Enter" || e.key === " ")
                      ) {
                        e.preventDefault();
                        onCardClick(item);
                      }
                    }
                  : undefined
              }
            >
              {renderCard(item)}
            </ContentCard>
          ))}
        </div>
      )}
    </ListShell>
  );
}
