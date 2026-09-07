/**
 * 渠道密钥加解密(AES-256-GCM):server 与 agent 共用(两端都要解密调 provider)。
 * secret 显式传参(来自各自进程的 APP_SECRET);落库密文格式 `iv.tag.body`(base64)。
 * 约定:只写不读——任何 API 响应永不回传明文,页面上只显示掩码。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** APP_SECRET(任意字符串)→ 32 字节 AES-256 密钥(sha256 派生,与首版落库密文兼容) */
export function deriveAesKey(appSecret: string): Buffer {
  return createHash("sha256").update(appSecret).digest();
}

export function encryptSecret(plain: string, appSecret: string): string {
  const iv = randomBytes(12);
  const enc = createCipheriv("aes-256-gcm", deriveAesKey(appSecret), iv);
  const body = Buffer.concat([enc.update(plain, "utf8"), enc.final()]);
  return `${iv.toString("base64")}.${enc.getAuthTag().toString("base64")}.${body.toString("base64")}`;
}

export function decryptSecret(enc: string, appSecret: string): string {
  const [iv, tag, body] = enc.split(".");
  if (!iv || !tag || !body) throw new Error("渠道密钥数据损坏");
  const dec = createDecipheriv("aes-256-gcm", deriveAesKey(appSecret), Buffer.from(iv, "base64"));
  dec.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([dec.update(Buffer.from(body, "base64")), dec.final()]).toString("utf8");
}

/** 页面展示掩码(密文也不回传,统一占位) */
export function maskSecret(_enc: string): string {
  return "sk-****(已加密保存)";
}
