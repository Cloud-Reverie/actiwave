"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useCreatorAssetLibrary } from "@actiwave/api/react";
import { AssetFileCard, assetFileKey } from "./asset-file-card";
import { MEDIA_ACCEPT, useAssetUploader } from "./asset-upload";
import { Loading } from "./loading";
import { currentFormFactor, isCompactFormFactor, useFormFactor, type FormFactor } from "@/lib/form-factor";
import { pickAsset, usePickedAsset } from "@/lib/asset-drag";
import { useAssistantDockWidth } from "@/lib/assistant-dock";

/** AI 子树根目录名(顶层保留名,与资产库页同规则) */
const AI_ROOT = "AI";

/**
 * 开关状态按档位分开记(ADR-052):桌面沿用旧键;折叠屏单独一键;
 * 手机竖屏 / 横屏不记,每次进入都收起,避免桌面上开过的栏盖住整屏。
 */
const storageKey = (ff: FormFactor) =>
  ff === "desktop" ? "actiwave.assetDock.open" : ff === "fold" ? "actiwave.assetDock.open:fold" : null;

function readOpen(ff: FormFactor): boolean {
  const key = storageKey(ff);
  if (!key) return false;
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
function writeOpen(ff: FormFactor, open: boolean) {
  const key = storageKey(ff);
  if (!key) return;
  try {
    window.localStorage.setItem(key, open ? "1" : "0");
  } catch {
    // 隐私模式等读写失败:只影响记忆,不影响使用
  }
}

/** 打开的侧边面板宽度(资产栏移到它左侧,便于从栏里拖到面板内的槽位) */
function useOpenSheetWidth(active: boolean): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const sheet = document.querySelector<HTMLElement>(".side-sheet.open");
        const w = sheet ? Math.round(sheet.getBoundingClientRect().width) : 0;
        // 面板几乎占满屏(手机)时不再让位,资产栏直接盖在面板上
        setWidth(w > window.innerWidth * 0.6 ? 0 : w);
      });
    };
    measure();
    // 侧边面板经 Overlay 挂到 body:监听 body 直接子节点增减,再等一帧让内容渲染
    const mo = new MutationObserver(() => {
      measure();
      window.setTimeout(measure, 80);
    });
    mo.observe(document.body, { childList: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      mo.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active]);
  return width;
}

/** 资产栏顶边对齐编辑区(站点顶栏之下) */
function useShellTop(active: boolean): number {
  const [top, setTop] = useState(0);
  useEffect(() => {
    if (!active) return;
    const measure = () =>
      setTop(Math.max(0, Math.round(document.querySelector(".admin-shell")?.getBoundingClientRect().top ?? 0)));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [active]);
  return top;
}

/**
 * 编辑器右侧资产栏(ADR-051):设定集画布 / 剧情画布 / 分镜工作台可开关。
 * 宽屏占一列(spacer 让出宽度),窄屏浮在内容上;本体挂到 body,侧边面板打开时不被设为不可交互,
 * 并移到面板左侧。文件卡可拖到实体卡槽位(图片)和分镜画面/拍列表(视频)。
 */
export function AssetDock({ projectId, surface }: { projectId: string; surface: string }) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const formFactor = useFormFactor();
  useEffect(() => {
    setMounted(true);
  }, []);
  // 换档(旋转、拉伸窗口)时按新档位的记忆重新决定开关
  useEffect(() => {
    setOpen(readOpen(currentFormFactor()));
  }, [formFactor]);
  const toggle = (next: boolean) => {
    setOpen(next);
    writeOpen(currentFormFactor(), next);
  };
  const sheetWidth = useOpenSheetWidth(mounted && open);
  // 小秘书面板在桌面占右侧一列:资产栏和收起时的「资产」标签都挪到它左边(侧边面板从最右边盖上来,取两者中宽的)
  const assistantWidth = useAssistantDockWidth();
  const top = useShellTop(mounted && open);
  const picked = usePickedAsset();
  const compact = isCompactFormFactor(formFactor);
  // 非桌面档资产栏盖在内容上,拿起一张卡后收起,让出目标,由底部放置条提示(ADR-052)
  const overlay = formFactor !== "desktop";
  useEffect(() => {
    if (picked && overlay) setOpen(false);
  }, [picked, overlay]);
  // 离开编辑器时放下手里的卡
  useEffect(() => () => pickAsset(null), []);

  if (!mounted) return null;
  return (
    <>
      {open && <div className="asset-dock-spacer" aria-hidden />}
      {createPortal(
        <div className="surface-portal asset-dock-host" data-surface={surface}>
        {picked && !open && (
          <div className="asset-place-bar" role="status">
            <span>
              <strong>已选「{picked.name}」</strong>
              <small>
                {picked.kind === "video" ? "点亮起的分镜画面或拍，设为该拍视频" : "点亮起的图，换成这一张"}
              </small>
            </span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => pickAsset(null)}>
              取消
            </button>
          </div>
        )}
        {open ? (
          <aside
            className="asset-dock"
            aria-label="资产栏"
            style={compact ? undefined : { top, right: Math.max(sheetWidth, assistantWidth) }}
          >
            <AssetDockBody projectId={projectId} onClose={() => toggle(false)} />
          </aside>
        ) : (
          <button
            type="button"
            className="asset-dock-tab"
            style={compact || !assistantWidth ? undefined : { right: assistantWidth }}
            onClick={() => toggle(true)}
            title="打开资产栏：上传素材，拖到人物、场景的图或分镜上使用"
          >
            资产
          </button>
        )}
        </div>,
        document.body,
      )}
    </>
  );
}

function AssetDockBody({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [folderId, setFolderId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | "image" | "video">("all");
  const [fresh, setFresh] = useState<string[]>([]);
  const { data, isLoading, error, refetch } = useCreatorAssetLibrary(projectId, folderId);
  const bc = data?.breadcrumb ?? [];
  const inAi = bc.length > 1 && bc[1]?.name === AI_ROOT;
  const uploader = useAssetUploader({
    projectId,
    // AI 子树只读:在里面上传时落到根目录并跳过去
    folderId: inAi ? undefined : (folderId ?? undefined),
    accept: MEDIA_ACCEPT,
    onUploaded: (files) => {
      setFresh(files.map(assetFileKey));
      if (inAi) setFolderId(null);
    },
  });
  const picked = usePickedAsset();
  const files = (data?.files ?? [])
    .filter((f) => f.kind === "image" || f.kind === "video")
    .filter((f) => kind === "all" || f.kind === kind)
    .filter((f) => f.name.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()))
    .sort((a, b) => Number(fresh.includes(assetFileKey(b))) - Number(fresh.includes(assetFileKey(a))));
  const go = (id: string | null) => {
    setQ("");
    setFolderId(id);
  };

  return (
    <div
      className={`asset-dock-inner${uploader.dragging ? " dragging" : ""}`}
      {...uploader.dropProps}
    >
      <header className="asset-dock-head">
        <h4>资产</h4>
        {uploader.button("上传", "btn btn-secondary btn-sm")}
        <button type="button" className="side-sheet-close" aria-label="收起资产栏" onClick={onClose}>
          ✕
        </button>
      </header>
      <nav className="asset-dock-crumb" aria-label="目录路径">
        {bc.map((c, i) => (
          <span key={c.id ?? "root"}>
            {i > 0 && <span className="asset-crumb-sep">/</span>}
            <button type="button" disabled={i === bc.length - 1} onClick={() => go(c.id)}>
              {c.name}
            </button>
          </span>
        ))}
      </nav>
      {(data?.folders.length ?? 0) > 0 && (
        <div className="asset-dock-folders">
          {data!.folders.map((f) => (
            <button type="button" key={f.id} onClick={() => go(f.id)}>
              <span aria-hidden>▰</span> {f.name}
              {f.kind === "system" && f.name !== AI_ROOT && <small>AI</small>}
            </button>
          ))}
        </div>
      )}
      <div className="asset-dock-filters">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索当前目录…"
          aria-label="搜索当前目录文件"
        />
        <div className="asset-dock-kinds" role="group" aria-label="类型">
          {(["all", "image", "video"] as const).map((k) => (
            <button
              type="button"
              key={k}
              className={kind === k ? "active" : ""}
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
            >
              {k === "all" ? "全部" : k === "image" ? "图片" : "视频"}
            </button>
          ))}
        </div>
      </div>
      <p className="asset-dock-hint">
        {uploader.dragging
          ? "松开即可上传"
          : picked
            ? `已选「${picked.name}」：点亮起的${picked.kind === "video" ? "分镜画面或拍" : "图"}放上去，Esc 取消。`
            : "图片拖到人物、场景的图上，视频拖到分镜画面或拍上；触屏先点卡片，再点要放的地方。"}
      </p>
      {(uploader.error || error) && (
        <p className="form-error">
          {uploader.error ?? "资产加载失败"}
          {error && (
            <button className="row-action" type="button" onClick={() => void refetch()}>
              重试
            </button>
          )}
        </p>
      )}
      <div className="asset-dock-scroll">
        {isLoading ? (
          <Loading />
        ) : files.length > 0 ? (
          <div className="asset-dock-grid">
            {files.map((f) => (
              <AssetFileCard
                key={assetFileKey(f)}
                file={f}
                fresh={fresh.includes(assetFileKey(f))}
                draggable
                selected={picked !== null && assetFileKey(picked) === assetFileKey(f)}
                onClick={() =>
                  pickAsset(picked && assetFileKey(picked) === assetFileKey(f) ? null : f)
                }
              />
            ))}
          </div>
        ) : (
          <p className="hint">{q || kind !== "all" ? "没有匹配的文件。" : "这个目录还没有图片或视频。"}</p>
        )}
      </div>
    </div>
  );
}
