import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, maskSecret } from "./crypto";

describe("渠道密钥加解密(AES-256-GCM)", () => {
  it("往返:同 secret 加密后可解回明文", () => {
    const enc = encryptSecret("sk-real-key-123", "app-secret-a");
    expect(enc).not.toContain("sk-real-key-123");
    expect(decryptSecret(enc, "app-secret-a")).toBe("sk-real-key-123");
  });

  it("密文格式:iv.tag.body 三段 base64", () => {
    const enc = encryptSecret("abc", "s");
    expect(enc.split(".")).toHaveLength(3);
  });

  it("密文随机化:同明文两次加密密文不同", () => {
    expect(encryptSecret("abc", "s")).not.toBe(encryptSecret("abc", "s"));
  });

  it("错 secret 解密失败抛错(GCM auth)", () => {
    const enc = encryptSecret("abc", "secret-a");
    expect(() => decryptSecret(enc, "secret-b")).toThrow();
  });

  it("损坏密文抛错", () => {
    expect(() => decryptSecret("not-a-cipher", "s")).toThrow(/损坏/);
  });

  it("掩码永不回传明文", () => {
    expect(maskSecret(encryptSecret("sk-x", "s"))).toBe("sk-****(已加密保存)");
  });
});
