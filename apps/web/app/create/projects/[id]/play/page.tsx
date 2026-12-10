"use client";
/**
 * 创作端草稿试玩页(ADR-028):实时读库的 playdata → ActiwavePlayer。
 * 存档 tag=draft(与已发布版本隔离);校验不过 400 时展示 issues 文案。
 * 顶部调试条:作品加了英文等语言时切试玩语言(ADR-074);「变量」面板可看当前变量并改值跳测(整改计划 3.1)。
 */
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import {
  ActiwavePlayer,
  createLocalStorageSaveStorage,
} from "@actiwave/runtime-react";
import { BrandLogo } from "@/components/brand-logo";
import Link from "next/link";
import { Loading } from "@/components/loading";
import { PlaytestDebug } from "@/components/playtest-vars";

export default function DraftPlayPage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const router = useRouter();

  const {
    data: bundle,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ["creator", "projects", id, "playdata"],
    queryFn: () => api.creatorPlaydata(id),
    enabled: id.length > 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (!id)
    return (
      <main className="page">
        <p className="form-error">缺少作品 id</p>
      </main>
    );
  if (isLoading) return <Loading />;
  if (isError || !bundle) {
    return (
      <main className="page draft-play-error">
        <h2>暂时无法试玩</h2>
        <p className="form-error">
          {(error as Error)?.message || "内容校验未通过"}
        </p>
        <p className="hint">按提示在画布修复后再来试玩。</p>
        <button
          type="button"
          className="graph-btn"
          onClick={() => router.push(`/create/projects/${id}/overview`)}
        >
          返回作品概览
        </button>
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
      bundle={bundle}
      saveStorage={createLocalStorageSaveStorage(id, "draft")}
      onExit={() => router.push(`/create/projects/${id}/overview`)}
      debug={(dbg) => <PlaytestDebug bundle={bundle} api={dbg} />}
    />
  );
}
