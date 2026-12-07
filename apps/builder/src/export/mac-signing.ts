import { access } from "node:fs/promises";

/**
 * Mac 包签名方式(ADR-069):
 *   - ad-hoc(默认):没有 Apple 开发者证书时的临时签名。浏览器下载的包带隔离属性,
 *     macOS 15+ 会提示「已损坏,无法打开」且没有「仍要打开」,玩家只能自己清隔离属性。
 *   - developer-id:Developer ID Application 证书签名 + 强化运行时 + 公证 + 装订票据,
 *     下载后双击即可打开。三个文件路径都配齐才启用,缺任何一个都退回 ad-hoc 并在启动时警告。
 *
 * 只读文件路径,不读文件内容;证书与密钥由运维从密码库放到构建机上(值不进仓库、不进日志)。
 *   APPLE_SIGN_P12_FILE            Developer ID Application 证书(.p12)
 *   APPLE_SIGN_P12_PASSWORD_FILE   .p12 的密码(单行文本文件)
 *   APPLE_NOTARY_API_KEY_FILE      App Store Connect API 密钥 JSON
 *                                  (rcodesign encode-app-store-connect-api-key 生成)
 */
export type MacSigning =
  | { mode: "ad-hoc" }
  | { mode: "developer-id"; p12File: string; p12PasswordFile: string; notaryKeyFile: string };

const ENV_KEYS = ["APPLE_SIGN_P12_FILE", "APPLE_SIGN_P12_PASSWORD_FILE", "APPLE_NOTARY_API_KEY_FILE"] as const;

/** 从环境变量读签名配置。全部为空 → ad-hoc;只配了一部分 → 报错,避免误以为已正式签名 */
export function macSigningFromEnv(env: NodeJS.ProcessEnv = process.env): MacSigning {
  const [p12File, p12PasswordFile, notaryKeyFile] = ENV_KEYS.map((k) => env[k]?.trim() ?? "");
  const set = [p12File, p12PasswordFile, notaryKeyFile].filter(Boolean).length;
  if (set === 0) return { mode: "ad-hoc" };
  if (set < ENV_KEYS.length) {
    const missing = ENV_KEYS.filter((k) => !env[k]?.trim());
    throw new Error(`Mac 正式签名配置不完整,缺少 ${missing.join("、")}(全部留空则使用 ad-hoc 签名)`);
  }
  return { mode: "developer-id", p12File: p12File!, p12PasswordFile: p12PasswordFile!, notaryKeyFile: notaryKeyFile! };
}

/** 启动自检:developer-id 模式下三个文件都要能读到 */
export async function checkMacSigningFiles(signing: MacSigning): Promise<string[]> {
  if (signing.mode !== "developer-id") return [];
  const problems: string[] = [];
  for (const [label, path] of [
    ["APPLE_SIGN_P12_FILE", signing.p12File],
    ["APPLE_SIGN_P12_PASSWORD_FILE", signing.p12PasswordFile],
    ["APPLE_NOTARY_API_KEY_FILE", signing.notaryKeyFile],
  ] as const) {
    try {
      await access(path);
    } catch {
      problems.push(`${label} 指向的文件不存在或不可读`);
    }
  }
  return problems;
}

/**
 * 生成 rcodesign 命令序列(纯函数,便于测试)。
 * developer-id:sign --for-notarization(自动要求 Developer ID 证书、时间戳、强化运行时)
 *   → notary-submit --staple(上传 .app,等公证结果,把票据装订进 .app,之后再打 zip)。
 */
export function macSignCommands(signing: MacSigning, appDir: string): string[][] {
  if (signing.mode === "ad-hoc") return [["sign", appDir]];
  return [
    [
      "sign",
      "--p12-file", signing.p12File,
      "--p12-password-file", signing.p12PasswordFile,
      "--for-notarization",
      appDir,
    ],
    [
      "notary-submit",
      "--api-key-file", signing.notaryKeyFile,
      "--staple",
      "--max-wait-seconds", "1800",
      appDir,
    ],
  ];
}
