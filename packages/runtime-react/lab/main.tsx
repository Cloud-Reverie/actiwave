import { createRoot } from "react-dom/client";
import type { PlayProgress, SaveData } from "@actiwave/runtime-core";
import { getPreset, type ThemeSpec } from "@actiwave/theme";
import { ActiwavePlayer, type SaveStorage } from "../src";
import { EXTREME_THEME, labBundle } from "./fixture";

/**
 * 查询参数：
 * - theme：none（无主题，经典播放器）| extreme（极端自定义主题）| 任一预设 id（lingbo、ink、tang、steampunk、future…）
 * - lang：zh | en
 * - spoiler：hidden | names | open（回廊剧透档位）
 * - cast=1：开局多一个选角画面
 * 存档只放内存，每次打开都是全新开局。
 */
const params = new URLSearchParams(location.search);
const themeId = params.get("theme") ?? "none";
const theme: ThemeSpec | undefined =
  themeId === "none" ? undefined : themeId === "extreme" ? EXTREME_THEME : getPreset(themeId)?.theme;
if (themeId !== "none" && !theme) throw new Error(`未知主题：${themeId}`);
const locale = params.get("lang") === "en" ? "en" : "zh";
const spoiler = (params.get("spoiler") ?? "names") as "hidden" | "names" | "open";

function memoryStorage(): SaveStorage {
  let save: SaveData | null = null;
  let progress: PlayProgress | null = null;
  return {
    load: () => save,
    save: (data) => void (save = data),
    clear: () => void (save = null),
    loadProgress: () => progress,
    saveProgress: (p) => void (progress = p),
  };
}

const bundle = labBundle({ theme, spoiler, cast: params.get("cast") === "1" });
const storage = memoryStorage();

createRoot(document.getElementById("root")!).render(
  <div style={{ position: "fixed", inset: 0 }}>
    <ActiwavePlayer bundle={bundle} saveStorage={storage} locale={locale} onExit={() => undefined} />
  </div>,
);
