/**
 * 把接口错误转成界面语言的提示。服务端报错文案是中文:中文界面直接用(信息更具体),
 * 英文界面按场景和状态码给本地化提示。
 */
import { ApiError } from "@actiwave/api/client";
import { STRINGS, type Strings } from "./i18n";

export type ErrorContext = "login" | "register" | "deleteAccount" | "report";

export function errorText(e: unknown, t: Strings, context: ErrorContext): string {
  const status = e instanceof ApiError ? e.status : 0;
  if (status === 0) return t.errNetwork;
  if (status === 429) return t.errTooMany;
  if (t === STRINGS.zh && e instanceof Error && e.message) return e.message;
  if (context === "login" && status === 401) return t.errBadLogin;
  if (context === "register" && status === 409) return t.errUsernameTaken;
  if (context === "register" && status === 400) return t.errRegisterFormat;
  if (context === "deleteAccount" && status === 400) return t.errWrongPassword;
  return t.errGeneric;
}
