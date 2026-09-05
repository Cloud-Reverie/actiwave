/**
 * 通用加载态:spinner + 文案,垂直水平居中(替代散落的 <p className="hint">加载中…</p>)。
 * 默认页面级,自撑 60vh,适合整页加载(守卫、页面首屏);
 * inline 适合卡片、表格区等容器内,撑 160px 居中即可。
 */
export function Loading({ label = "加载中…", inline = false }: { label?: string; inline?: boolean }) {
  return (
    <div className={inline ? "loading loading-inline" : "loading"} role="status">
      <span className="loading-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
