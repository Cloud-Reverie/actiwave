"use client";

/**
 * 管理端 · 服务监控(ADR-036):按 apps/ 服务分 section,每 section 卡片=实例。
 * 数据源 GET /api/admin/monitor/services(server 自采+web 探活+agent/builder/assistant 心跳聚合);
 * 1 分钟自动刷新(refetchInterval,后台页签也刷)+ 手动刷新。
 */
import { useAdminMonitorServices } from "@actiwave/api/react";
import type { BackupProtection, HostMetrics, MonitoredService } from "@actiwave/api";

const APP_SECTIONS: Array<{ app: MonitoredService["app"]; title: string; desc: string }> = [
  { app: "server", title: "server · API 服务", desc: "NestJS :3001，契约与业务中枢" },
  { app: "web", title: "web · 站点", desc: "Next.js :3002，一站三区" },
  { app: "agent", title: "agent · 生成 worker", desc: "pg-boss 消费，图片/视频生成" },
  { app: "builder", title: "builder · 导出构建", desc: "服务器容器，通用壳注入出 Mac / Windows / 安卓包" },
  { app: "assistant", title: "assistant · 小秘书 worker", desc: "领排队的对话轮次，跑 AI 小秘书的循环" },
];

function fmtBytes(bytes: number): string {
  if (bytes >= 1 << 30) return `${(bytes / (1 << 30)).toFixed(1)}G`;
  if (bytes >= 1 << 20) return `${(bytes / (1 << 20)).toFixed(0)}M`;
  return `${(bytes / (1 << 10)).toFixed(0)}K`;
}

function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}天${h}时`;
  if (h > 0) return `${h}时${m}分`;
  return `${m}分`;
}

function pct(used: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((used / total) * 100));
}

/** 用量条(内存/磁盘=字节;CPU 负载=核数);>85% 红、>70% 黄 */
function Meter({ label, valueText, used, total }: { label: string; valueText: string; used: number; total: number }) {
  const p = pct(used, total);
  const tone = p > 85 ? "hot" : p > 70 ? "warm" : "ok";
  return (
    <div className="monitor-meter">
      <div className="monitor-meter-head">
        <span>{label}</span>
        <span className="monitor-meter-val">{valueText} · {p}%</span>
      </div>
      <div className="monitor-bar">
        <div className={`monitor-bar-fill ${tone}`} style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}

function ServiceCard({ svc, snapshotHost }: { svc: MonitoredService; snapshotHost: HostMetrics }) {
  // host 为 null = 与 server 同宿主,展示快照 host(builder/agent 自报各自机器)
  const host = svc.host ?? snapshotHost;
  const loadPerCore = host.cpuCount > 0 ? host.loadAvg1 / host.cpuCount : 0;
  const loadPct = Math.min(100, Math.round(loadPerCore * 100));
  return (
    <div className={`monitor-card${svc.status === "online" ? "" : " down"}`}>
      <div className="monitor-card-head">
        <span className={`monitor-pill ${svc.status === "online" ? "on" : "off"}`}>
          {svc.status === "online" ? "在线" : "离线"}
        </span>
        <span className="monitor-instance mono">{svc.instance}</span>
        {svc.latencyMs != null ? <span className="monitor-latency">{svc.latencyMs}ms</span> : null}
      </div>
      <div className="monitor-host">{host.platform} · {host.cpuCount} 核</div>
      <Meter label="CPU 负载" valueText={`${host.loadAvg1.toFixed(2)} / ${host.cpuCount} 核`} used={host.loadAvg1} total={host.cpuCount} />
      <Meter label="内存" valueText={`${fmtBytes(host.memUsedBytes)} / ${fmtBytes(host.memTotalBytes)}`} used={host.memUsedBytes} total={host.memTotalBytes} />
      <Meter label="磁盘" valueText={`${fmtBytes(host.diskUsedBytes)} / ${fmtBytes(host.diskTotalBytes)}`} used={host.diskUsedBytes} total={host.diskTotalBytes} />
      <div className="monitor-proc">
        {svc.proc ? (
          <>
            <span>PID {svc.proc.pid}</span>
            <span>运行 {fmtUptime(svc.proc.uptimeSec)}</span>
            <span>RSS {fmtBytes(svc.proc.rssBytes)}</span>
            <span className="mono">{svc.proc.nodeVersion}</span>
          </>
        ) : (
          <span className="row-sub">进程指标不可见（web 由 server 探活）</span>
        )}
      </div>
      {svc.lastSeenAt ? (
        <div className="monitor-seen">心跳 {new Date(svc.lastSeenAt).toLocaleTimeString("zh-CN")}</div>
      ) : null}
    </div>
  );
}

const PROBE_LABELS: Record<string, string> = {
  database: "Postgres(select 1)",
  queue: "pg-boss 队列",
  storage: "存储卷（写读删）",
};

function BackupCard({ data }: { data: BackupProtection }) {
  const labels: Record<string,string> = { unconfigured: '未配置', ok: '正常', stale: '已过期', failed: '失败', unverified: '尚未验证', unavailable: '无法读取', warning: '空间不足30%', critical: '空间不足15%' };
  const items = [
    { title: '本机备份', status: data.local, detail: data.snapshotAt ? `快照 ${new Date(data.snapshotAt).toLocaleString('zh-CN')}` : '尚无成功快照' },
    { title: '异机副本', status: data.offsite, detail: data.offsite === 'unconfigured' ? '需要配置独立接收端' : '与最近成功快照核对' },
    { title: '隔离恢复演练', status: data.restore, detail: data.restoredAt ? `完成 ${new Date(data.restoredAt).toLocaleString('zh-CN')}` : '尚未完成恢复验证' },
    { title: '磁盘余量', status: data.disk, detail: `文件 ${data.storageFreeBytes === null ? '未知' : fmtBytes(data.storageFreeBytes)} · 备份 ${data.backupFreeBytes === null ? '未知' : fmtBytes(data.backupFreeBytes)}` },
  ];
  return <section className="admin-subsection"><h2>数据恢复保障</h2>
    <p className="admin-page-hint">备份超过24小时、演练超过30天会标记过期。恢复配置与密钥：{data.configIncluded ? '已纳入受控备份' : '尚未纳入备份'}。</p>
    <div className="monitor-grid">{items.map(item => <div key={item.title} className={`monitor-card${item.status === 'ok' ? '' : ' down'}`}>
      <div className="monitor-card-head"><span className={`monitor-pill ${item.status === 'ok' ? 'on' : 'off'}`}>{labels[item.status]}</span><span>{item.title}</span></div>
      <p className="row-sub">{item.detail}</p>
    </div>)}</div>
  </section>;
}

export default function AdminMonitorPage() {
  const { data, isLoading, isError, refetch, isFetching, dataUpdatedAt } = useAdminMonitorServices();
  return (
    <div className="list-view">
      <div className="admin-bar">
        <h1>服务监控</h1>
        <div className="admin-bar-actions">
          <span className="row-sub">
            {dataUpdatedAt ? `最后更新 ${new Date(dataUpdatedAt).toLocaleTimeString("zh-CN")}` : "尚未获取"}
            （每分钟自动刷新）
          </span>
          <button type="button" className="button-link" onClick={() => void refetch()} disabled={isFetching}>
            {isFetching ? "刷新中…" : "手动刷新"}
          </button>
        </div>
      </div>
      <div className="admin-fill">
        {isLoading ? <p className="admin-page-hint">加载中…</p> : null}
        {isError ? <p className="form-error">监控数据获取失败，请刷新重试。</p> : null}
        {data ? (
          <>
            <BackupCard data={data.backup} />
            <section className="admin-subsection">
              <h2>依赖探针</h2>
              <p className="admin-page-hint" style={{ margin: "0 0 10px" }}>
                server 关键依赖实时探活（与 /api/health/deep 同源；任一失败部署检查即红）。
              </p>
              <div className="monitor-grid">
                {data.probes.map((p) => (
                  <div className={`monitor-card${p.ok ? "" : " down"}`} key={p.name}>
                    <div className="monitor-card-head">
                      <span className={`monitor-pill ${p.ok ? "on" : "off"}`}>{p.ok ? "正常" : "异常"}</span>
                      <span className="monitor-instance">{PROBE_LABELS[p.name] ?? p.name}</span>
                      <span className="monitor-latency">{p.latencyMs}ms</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            {APP_SECTIONS.map((sec) => {
              const instances = data.services.filter((s) => s.app === sec.app);
              return (
                <section className="admin-subsection" key={sec.app}>
                  <h2>{sec.title}</h2>
                  <p className="admin-page-hint" style={{ margin: "0 0 10px" }}>{sec.desc}</p>
                  {instances.length === 0 ? (
                    <p className="admin-page-hint">无实例上报（未部署或心跳未到）。</p>
                  ) : (
                    <div className="monitor-grid">
                      {instances.map((s) => (
                        <ServiceCard key={`${s.app}:${s.instance}`} svc={s} snapshotHost={data.host} />
                      ))}
                    </div>
                  )}
                </section>
                  );
                })}
              </>
            ) : null}
      </div>
    </div>
  );
}
