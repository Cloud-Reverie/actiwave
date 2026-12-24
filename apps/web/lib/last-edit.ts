/**
 * 概览「继续编辑」:记住每部作品最后停留的编辑页(本机 localStorage,不上服务器)。
 * 只记编辑类页面:作品结构、人物与场景、剧情、章节路线、分镜工作台、画面与视频、翻译;
 * 概览、试玩、路径表、发布不算「编辑到哪儿了」。没记录时回到剧情。
 */

const KEY = "actiwave.lastEdit.v1";
const MAX_WORKS = 30;

export interface EditPlace {
  /** 站内地址(含查询串,如剧情线) */
  href: string;
  /** 页面名,用于按钮提示 */
  label: string;
}

type Store = Record<string, { href: string; at: number }>;

/** 这个地址是不是作品内的编辑页;是就给出作品 id 与页面名 */
export function editPlaceOf(pathname: string): { projectId: string; label: string } | null {
  const m = pathname.replace(/\/$/, "").match(/^\/create\/projects\/([^/]+)(\/.*)?$/);
  if (!m || m[1] === "new") return null;
  const rest = m[2] ?? "";
  const label =
    rest === ""
      ? "作品结构"
      : rest === "/codex"
        ? "人物与场景"
        : rest === "/graph"
          ? "剧情"
          : rest === "/route"
            ? "章节路线"
            : /^\/graph\/shot\/[^/]+$/.test(rest)
              ? "分镜工作台"
              : rest === "/frames"
                ? "画面与视频"
                : rest === "/translate"
                  ? "翻译"
                  : null;
  return label ? { projectId: m[1]!, label } : null;
}

function read(storage: Storage): Store {
  try {
    const raw = JSON.parse(storage.getItem(KEY) ?? "{}") as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Store) : {};
  } catch {
    return {};
  }
}

/** 进入编辑页时记一笔(只保留最近 MAX_WORKS 部作品) */
export function recordLastEdit(pathname: string, search: string, storage: Storage | undefined = globalThis.localStorage, now = Date.now()): void {
  const place = editPlaceOf(pathname);
  if (!place || !storage) return;
  const store = read(storage);
  store[place.projectId] = { href: pathname + (search && search !== "?" ? (search.startsWith("?") ? search : `?${search}`) : ""), at: now };
  const kept = Object.entries(store)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_WORKS);
  try {
    storage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // 存满或被禁用:不影响编辑
  }
}

/** 这部作品上次编辑到哪儿;没记录(或记录已不是编辑页)时回到剧情 */
export function lastEditOf(projectId: string, storage: Storage | undefined = globalThis.localStorage): EditPlace {
  const fallback = { href: `/create/projects/${projectId}/graph`, label: "剧情" };
  if (!storage) return fallback;
  const hit = read(storage)[projectId];
  if (!hit || typeof hit.href !== "string") return fallback;
  const path = hit.href.split("?")[0] ?? "";
  const place = editPlaceOf(path);
  return place && place.projectId === projectId ? { href: hit.href, label: place.label } : fallback;
}
