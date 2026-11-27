"use client";
/**
 * 消费端播放页(ADR-028):匿名可玩;拉最新发布 bundle → ActiwavePlayer。
 * 标题画面即详情面(封面+简介+开始/加载存档/结束游戏),无独立详情页。
 */
import { useEffect, useMemo, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { ActiwavePlayer, type PlayTelemetryEvent } from "@actiwave/runtime-react";
import { createLocalStorageSaveStorage } from "@actiwave/runtime-react";
import type { PlayEvent } from "@actiwave/api";
import { createPlayTelemetry } from "@/lib/play-telemetry";
import { BrandLogo } from "@/components/brand-logo";
import Link from "next/link";
import { Loading } from "@/components/loading";

export default function WorkPlayPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const router = useRouter();

  const {
    data: bundle,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ["works", id, "bundle", "latest"],
    queryFn: () => api.worksBundle(id, "latest"),
    enabled: id.length > 0,
    retry: false,
  });

  // 游玩埋点(ADR-062):匿名攒批上报;首屏加载时长 = 打开播放页到播放数据就绪
  const openedAt = useRef(typeof performance === "undefined" ? 0 : performance.now());
  const version = bundle?.version;
  const telemetry = useMemo(
    () =>
      id && version
        ? createPlayTelemetry({
            workId: id,
            version,
            send: (workId, batch) => api.worksPlayEvents(workId, batch),
            env: typeof navigator === "undefined" ? undefined : (navigator as Navigator & { globalPrivacyControl?: boolean }),
          })
        : null,
    [id, version],
  );
  useEffect(() => {
    if (!telemetry) return;
    telemetry.trackLoad(performance.now() - openedAt.current);
    return () => telemetry.dispose();
  }, [telemetry]);
  const onTelemetry = useMemo(() => (telemetry ? (e: PlayTelemetryEvent) => telemetry.track(e satisfies PlayEvent) : undefined), [telemetry]);

  if (!id)
    return (
      <main className="page">
        <p className="form-error">缺少作品 id</p>
      </main>
    );
  if (isLoading) return <Loading />;
  if (isError || !bundle) {
    return (
      <main className="page">
        <p className="form-error">
          作品不存在或未发布
          {(error as Error)?.message ? `:${(error as Error).message}` : ""}
        </p>
      </main>
    );
  }

  return (
    <ActiwavePlayer
      branding={
        <Link href="/" aria-label="ActiWave 凌波首页">
          <BrandLogo wordmark variant="dark" />
        </Link>
      }
      bundle={bundle.bundle}
      saveStorage={createLocalStorageSaveStorage(id, `v${bundle.version}`)}
      onExit={() => router.push("/")}
      onTelemetry={onTelemetry}
      published
    />
  );
}
