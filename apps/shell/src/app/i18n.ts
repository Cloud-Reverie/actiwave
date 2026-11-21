/** App 界面文案(ADR-049 中英双语):按系统语言自动选择,设置页可切换。作品内容不翻译。 */
import type { PlayerLocale } from "@actiwave/runtime-react";

export type Locale = PlayerLocale;

const zh = {
  appName: "凌波",
  tabDiscover: "发现",
  tabLibrary: "我的",
  loading: "加载中…",
  offline: "网络不可用，只能播放已下载的作品",
  retry: "重试",
  empty: "暂无作品",
  by: "作者",
  download: "下载",
  downloading: "下载中",
  cancel: "取消",
  play: "开始游玩",
  update: "更新到新版本",
  updateAvailable: "有新版本",
  remove: "删除下载",
  removeConfirm: "删除已下载的内容？存档不会删除。",
  removeAction: "删除",
  downloaded: "已下载",
  downloadFailed: "下载失败",
  size: "大小",
  version: "版本",
  report: "举报作品",
  block: "屏蔽作者",
  unblock: "取消屏蔽",
  blockedHint: "已屏蔽该作者，其作品不再出现在发现页",
  blockNeedsLogin: "登录后才能屏蔽作者",
  reportTitle: "举报这部作品",
  reportDetail: "补充说明（可选）",
  reportSubmit: "提交举报",
  reportDone: "已收到举报，我们会尽快处理",
  reasons: {
    sexual: "色情低俗",
    violence: "暴力血腥",
    hate: "仇恨歧视",
    illegal: "违法内容",
    copyright: "侵犯版权",
    spam: "垃圾内容",
    other: "其他",
  },
  myDownloads: "已下载",
  noDownloads: "还没有下载作品，去发现页看看",
  storage: "占用空间",
  settings: "设置",
  account: "账号",
  login: "登录",
  register: "注册",
  logout: "退出登录",
  username: "用户名",
  password: "密码",
  noAccount: "没有账号？注册",
  haveAccount: "已有账号？登录",
  loggedInAs: "当前账号",
  guest: "未登录（游客）",
  cloudSaveHint: "登录后存档会同步到云端，换设备也能接着玩",
  language: "语言",
  langAuto: "跟随系统",
  privacy: "隐私政策",
  terms: "用户协议",
  deleteAccount: "删除账号",
  deleteAccountWarn: "删除后账号与云存档无法恢复，你发布的作品会下线。请输入密码确认。",
  deleteAccountConfirm: "确认删除",
  deleted: "账号已删除",
  blockedList: "已屏蔽的作者",
  noBlocked: "没有屏蔽任何作者",
  back: "返回",
  close: "关闭",
  aboutVersion: "版本",
  errNetwork: "网络不可用，请稍后再试",
  errBadLogin: "用户名或密码错误",
  errUsernameTaken: "用户名已被占用",
  errRegisterFormat: "用户名须为 2-32 位字母、数字、下划线或中文，密码至少 8 位",
  errWrongPassword: "密码不正确",
  errTooMany: "操作太频繁，请稍后再试",
  errGeneric: "操作失败，请稍后再试",
};

const en: typeof zh = {
  appName: "ActiWave",
  tabDiscover: "Discover",
  tabLibrary: "Library",
  loading: "Loading…",
  offline: "You're offline. Downloaded stories are still playable.",
  retry: "Retry",
  empty: "No stories yet",
  by: "By",
  download: "Download",
  downloading: "Downloading",
  cancel: "Cancel",
  play: "Play",
  update: "Update to the new version",
  updateAvailable: "Update available",
  remove: "Remove download",
  removeConfirm: "Remove the downloaded content? Your saves are kept.",
  removeAction: "Remove",
  downloaded: "Downloaded",
  downloadFailed: "Download failed",
  size: "Size",
  version: "Version",
  report: "Report",
  block: "Block creator",
  unblock: "Unblock",
  blockedHint: "Creator blocked. Their stories are hidden from Discover.",
  blockNeedsLogin: "Log in to block creators",
  reportTitle: "Report this story",
  reportDetail: "Details (optional)",
  reportSubmit: "Submit",
  reportDone: "Thanks, we'll review your report soon",
  reasons: {
    sexual: "Sexual content",
    violence: "Violence or gore",
    hate: "Hate or harassment",
    illegal: "Illegal content",
    copyright: "Copyright infringement",
    spam: "Spam",
    other: "Other",
  },
  myDownloads: "Downloaded",
  noDownloads: "Nothing downloaded yet. Find a story in Discover.",
  storage: "Storage used",
  settings: "Settings",
  account: "Account",
  login: "Log in",
  register: "Sign up",
  logout: "Log out",
  username: "Username",
  password: "Password",
  noAccount: "No account? Sign up",
  haveAccount: "Have an account? Log in",
  loggedInAs: "Signed in as",
  guest: "Not signed in (guest)",
  cloudSaveHint: "Sign in to sync your saves and continue on any device",
  language: "Language",
  langAuto: "System",
  privacy: "Privacy Policy",
  terms: "Terms of Service",
  deleteAccount: "Delete account",
  deleteAccountWarn: "Your account and cloud saves can't be recovered, and stories you published will be taken offline. Enter your password to confirm.",
  deleteAccountConfirm: "Delete",
  deleted: "Account deleted",
  blockedList: "Blocked creators",
  noBlocked: "You haven't blocked anyone",
  back: "Back",
  close: "Close",
  aboutVersion: "Version",
  errNetwork: "Network unavailable. Please try again later.",
  errBadLogin: "Wrong username or password",
  errUsernameTaken: "That username is taken",
  errRegisterFormat: "Usernames are 2–32 letters, digits or underscores; passwords need at least 8 characters",
  errWrongPassword: "Incorrect password",
  errTooMany: "Too many attempts. Please try again later.",
  errGeneric: "Something went wrong. Please try again.",
};

export type Strings = typeof zh;
export const STRINGS: Record<Locale, Strings> = { zh, en };

const LANG_KEY = "actiwave.app.lang";

/** 用户选择的语言;"auto" 跟随系统 */
export function savedLanguage(): Locale | "auto" {
  try {
    const v = localStorage.getItem(LANG_KEY);
    return v === "zh" || v === "en" ? v : "auto";
  } catch {
    return "auto";
  }
}

export function saveLanguage(v: Locale | "auto"): void {
  try {
    if (v === "auto") localStorage.removeItem(LANG_KEY);
    else localStorage.setItem(LANG_KEY, v);
  } catch {
    // 尽力而为
  }
}

export function resolveLocale(choice: Locale | "auto" = savedLanguage()): Locale {
  if (choice !== "auto") return choice;
  const lang = (typeof navigator !== "undefined" ? navigator.language : "zh").toLowerCase();
  return lang.startsWith("zh") ? "zh" : "en";
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}
