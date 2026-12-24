import type { SVGProps } from "react";

/**
 * 全站统一图标集(ADR-037 「深水剧场」):内联 stroke SVG,currentColor 继承文字色。
 * 风格与侧栏既有图标一致(24 viewBox / strokeWidth 1.8 / 圆角线帽)。
 * 用于渐进替换画布与按钮里的 emoji(🧭📖🎬🖊️🔊➕✅❌🗑✨🕘📁 等)及易踩字体回退坑的
 * ▶(U+25B6 会撑大行盒)类字符。新增图标照 Icon 壳加 paths 即可。
 */
type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 16, children, ...rest }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      {children}
    </svg>
  );
}

export const IconPlay = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 5.5v13l10-6.5-10-6.5Z" />
  </Icon>
);

export const IconDownload = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4v10m0 0 4-4m-4 4-4-4" />
    <path d="M4.5 18.5h15" />
  </Icon>
);

export const IconRemix = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="6" cy="18" r="2.5" />
    <circle cx="18" cy="8" r="2.5" />
    <path d="M6 8.5v7M6 12c0-3.5 3-4 6-4h3.5" />
  </Icon>
);

export const IconPublish = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 16V5m0 0-4 4m4-4 4 4" />
    <path d="M4.5 19.5h15" />
  </Icon>
);

export const IconTrash = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.5 6.5h15M9.5 6V4.5h5V6" />
    <path d="M6.5 6.5 7.5 20h9l1-13.5" />
    <path d="M10 10.5v6m4-6v6" />
  </Icon>
);

export const IconEdit = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14.5 5.5 18.5 9.5 8.5 19.5H4.5v-4L14.5 5.5Z" />
    <path d="m12.5 7.5 4 4" />
  </Icon>
);

export const IconPlus = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const IconCheck = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);

export const IconX = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);

export const IconChevronDown = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6 9.5 6 6 6-6" />
  </Icon>
);

export const IconRefresh = (p: IconProps) => (
  <Icon {...p}>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
    <path d="M19.8 3.8v4h-4" />
  </Icon>
);

export const IconEye = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

export const IconEyeOff = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 4l16 16" />
    <path d="M9.9 5.9A9.4 9.4 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.6M6.6 6.9A16.4 16.4 0 0 0 2.5 12S6 18.5 12 18.5c1.2 0 2.3-.3 3.3-.7" />
  </Icon>
);

export const IconBook = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 3.5h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3h-7v-14Z" />
    <path d="M21.5 3.5h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7v-14Z" />
  </Icon>
);

export const IconCompass = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9.5" />
    <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
  </Icon>
);

export const IconFilm = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="4.5" width="18" height="15" rx="2" />
    <path d="M7.5 4.5v15M16.5 4.5v15M3 9.5h4.5M3 14.5h4.5M16.5 9.5H21M16.5 14.5H21" />
  </Icon>
);

export const IconImage = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="m21 15-5-5L5 21" />
  </Icon>
);

export const IconMusic = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 18V6l10-2v12" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="16.5" cy="16" r="2.5" />
  </Icon>
);

export const IconClock = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.5 2" />
  </Icon>
);

export const IconSparkle = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18.5l-1.8-5.9L4.5 10.8 10.2 9 12 3.5Z" />
    <path d="M19 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
  </Icon>
);

export const IconArrowRight = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.5 12h15m0 0-6-6m6 6-6 6" />
  </Icon>
);

export const IconUser = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M4.5 20c.8-3.5 3.8-5.5 7.5-5.5s6.7 2 7.5 5.5" />
  </Icon>
);

export const IconFolder = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 6.5v11h17v-9h-8l-2-2h-7Z" />
    <path d="M3.5 6.5v-1.5h6l2 2" />
  </Icon>
);

export const IconChevronRight = (p: IconProps) => (
  <Icon {...p}>
    <path d="m9 6 6 6-6 6" />
  </Icon>
);

export const IconChevronLeft = (p: IconProps) => (
  <Icon {...p}>
    <path d="m15 6-6 6 6 6" />
  </Icon>
);

export const IconSearch = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4 4" />
  </Icon>
);

export const IconList = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
  </Icon>
);

export const IconExternal = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 16 17 7M9.5 7H17v7.5" />
  </Icon>
);

/** 上手步骤 */
export const IconFlag = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 20.5V4.5M6 5h11l-2 3.5 2 3.5H6" />
  </Icon>
);

/** 平台规则 */
export const IconShield = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3.8 5.5 6v5.5c0 4 2.7 6.9 6.5 8.7 3.8-1.8 6.5-4.7 6.5-8.7V6L12 3.8Z" />
    <path d="m9.2 12 2 2 3.6-3.8" />
  </Icon>
);

/** 帮助、常见问题 */
export const IconHelp = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.6 9.5a2.4 2.4 0 1 1 3.5 2.2c-.7.4-1.1.8-1.1 1.6M12 16.4h.01" />
  </Icon>
);

/**
 * 画布浮岛图标（ADR-071）：20 viewBox、描边 1.75、默认 18px，与浮岛按钮 36px 配套。
 * 浮岛里只用这一套，不混 emoji 或文字符号。
 */
const ISLAND_PATHS = {
  back: <path d="M12 4l-6 6 6 6" />,
  plus: <path d="M10 4v12M4 10h12" />,
  minus: <path d="M4 10h12" />,
  layout: (
    <>
      <rect x="3" y="4" width="6" height="5" rx="1" />
      <rect x="11" y="4" width="6" height="3" rx="1" />
      <rect x="11" y="9" width="6" height="7" rx="1" />
      <rect x="3" y="11" width="6" height="5" rx="1" />
    </>
  ),
  chapter: <path d="M5 3h10v14l-5-3-5 3z" />,
  history: (
    <>
      <path d="M3.5 10a6.5 6.5 0 1 0 2-4.7" />
      <path d="M3 3v3.5h3.5" />
      <path d="M10 6.5V10l2.5 1.5" />
    </>
  ),
  fit: <path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />,
  locate: (
    <>
      <circle cx="10" cy="10" r="5" />
      <path d="M10 1.5v3M10 15.5v3M1.5 10h3M15.5 10h3" />
    </>
  ),
  info: (
    <>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 9v5M10 6.2v.1" />
    </>
  ),
  minimap: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <rect x="9" y="9" width="5" height="4" rx="1" />
    </>
  ),
  check: <path d="M4 10.5l4 4 8-9" />,
  tree: (
    <>
      <circle cx="5" cy="5" r="2" />
      <circle cx="15" cy="5" r="2" />
      <circle cx="15" cy="15" r="2" />
      <path d="M7 5h6M5 7v4c0 2 1 4 3 4h5" />
    </>
  ),
  play: <path d="M6 4l10 6-10 6z" fill="currentColor" />,
  hub: (
    <>
      <path d="M2 13c3-5 6-7 8-7s5 2 8 7" />
      <path d="M2 16.5c3-1.5 5-1.5 8 0s5 1.5 8 0" />
    </>
  ),
  codex: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M12.5 7.5l-1.8 4.2-4.2 1.8 1.8-4.2z" />
    </>
  ),
  graph: (
    <>
      <path d="M2 10h5c3 0 4-5 10-5" />
      <path d="M7 10c3 0 4 5 10 5" />
    </>
  ),
  shot: (
    <>
      <rect x="3" y="5" width="14" height="10" rx="2" />
      <path d="M8 8l4 2-4 2z" />
    </>
  ),
  chevron: <path d="M6 8l4 4 4-4" />,
  rename: <path d="M4 16h3l8.5-8.5-3-3L4 13v3zM11 6l3 3" />,
  image: (
    <>
      <rect x="3" y="4" width="14" height="12" rx="2" />
      <circle cx="7.5" cy="8.5" r="1.5" />
      <path d="M17 13l-4-4-7 7" />
    </>
  ),
  ending: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <circle cx="10" cy="10" r="2.5" />
    </>
  ),
  close: <path d="M5 5l10 10M15 5L5 15" />,
  undo: (
    <>
      <path d="M7 5L3.5 8.5 7 12" />
      <path d="M3.5 8.5H12a4.5 4.5 0 0 1 0 9H9" />
    </>
  ),
  redo: (
    <>
      <path d="M13 5l3.5 3.5L13 12" />
      <path d="M16.5 8.5H8a4.5 4.5 0 0 0 0 9h3" />
    </>
  ),
  layers: (
    <>
      <path d="M10 3l7.5 4L10 11 2.5 7z" />
      <path d="M2.5 10.5L10 14.5l7.5-4" />
      <path d="M2.5 14L10 18l7.5-4" />
    </>
  ),
  // 章节路线(ADR-097)与它带来的标记
  route: (
    <>
      <circle cx="4.5" cy="4.5" r="2" />
      <circle cx="15.5" cy="15.5" r="2" />
      <path d="M6.5 4.5h6a2.75 2.75 0 0 1 0 5.5h-5a2.75 2.75 0 0 0 0 5.5h6" />
    </>
  ),
  walk: (
    <>
      <circle cx="11" cy="3.6" r="1.5" />
      <path d="M6 17.5l2.4-5.8 2.6 2.5v3.3" />
      <path d="M8.4 11.7l.8-5 3.4 2.5 2.4.8" />
      <path d="M9.2 6.7L6 8.4l-.9 2.5" />
    </>
  ),
  cards: (
    <>
      <rect x="3" y="3" width="5.5" height="5.5" rx="1.2" />
      <rect x="11.5" y="3" width="5.5" height="5.5" rx="1.2" />
      <rect x="3" y="11.5" width="5.5" height="5.5" rx="1.2" />
      <rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.2" />
    </>
  ),
  pin: (
    <>
      <path d="M10 18s6-5.2 6-9.8a6 6 0 0 0-12 0C4 12.8 10 18 10 18z" />
      <circle cx="10" cy="8.2" r="2.1" />
    </>
  ),
  move: <path d="M10 2.5v15M2.5 10h15M7.8 4.7L10 2.5l2.2 2.2M7.8 15.3l2.2 2.2 2.2-2.2M4.7 7.8L2.5 10l2.2 2.2M15.3 7.8l2.2 2.2-2.2 2.2" />,
  list: <path d="M7.5 5H17M7.5 10H17M7.5 15H17M3.5 5h.01M3.5 10h.01M3.5 15h.01" />,
  flag: <path d="M5 17V3.5M5 4h9.5l-2 3.25 2 3.25H5" />,
  entry: <path d="M7 5l7 5-7 5z" />,
  lock: (
    <>
      <rect x="4" y="9" width="12" height="8" rx="1.8" />
      <path d="M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9" />
    </>
  ),
  warning: <path d="M10 3.5L2.5 16.5h15zM10 8.5v3.5M10 14.3v.1" />,
  // 手机版分镜(方案第 6 期)用到的
  next: <path d="M8 4l6 6-6 6" />,
  arrow: <path d="M4 10h11M11 6l4 4-4 4" />,
  up: <path d="M4 12l6-6 6 6" />,
  down: <path d="M4 8l6 6 6-6" />,
  more: <path d="M4.5 10h.01M10 10h.01M15.5 10h.01" strokeWidth={2.4} />,
  grip: <path d="M4 7h12M4 10h12M4 13h12" />,
  spark: <path d="M9 3l1.6 4.4L15 9l-4.4 1.6L9 15l-1.6-4.4L3 9l4.4-1.6zM15.5 13.5v3M14 15h3" />,
  camera: (
    <>
      <path d="M3 7h3l1.5-2.5h5L14 7h3v9H3z" />
      <circle cx="10" cy="11.2" r="2.8" />
    </>
  ),
  user: (
    <>
      <circle cx="10" cy="7" r="3" />
      <path d="M4 16.5c.8-3 3-4.5 6-4.5s5.2 1.5 6 4.5" />
    </>
  ),
} as const;

export type IslandIconName = keyof typeof ISLAND_PATHS;

export function IslandIcon({ name, size = 18, ...rest }: SVGProps<SVGSVGElement> & { name: IslandIconName; size?: number }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
      {...rest}
    >
      {ISLAND_PATHS[name]}
    </svg>
  );
}

/** 语言和翻译 */
export const IconLanguage = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5 8 6 6" />
    <path d="m4 14 6-6 2-3" />
    <path d="M2 5h12M7 2h1" />
    <path d="m22 22-5-10-5 10M14 18h6" />
  </Icon>
);

/** 标题图、标题文字 */
export const IconTitle = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 7.5V5h14v2.5M12 5v14M9 19h6" />
  </Icon>
);

/** 剧情回廊:走过的岔路 */
export const IconGallery = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="18" cy="6" r="2.5" />
    <circle cx="12" cy="18.5" r="2.5" />
    <path d="M6 8.5c0 4 6 3 6 7.5M18 8.5c0 4-6 3-6 7.5" />
  </Icon>
);

/** 提醒:不拦,但该知道 */
export const IconInfo = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </Icon>
);
