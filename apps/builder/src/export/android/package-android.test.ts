import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync, crc32, inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ATTR, BinaryXml } from "./axml";
import { workIcon } from "./icon";
import { androidPackageOf, packageAndroid, rewriteManifest } from "./package-android";
import { androidSigningKeyFromEnv } from "./sign";
import { ZipWriter, readZip, type ZipEntry } from "./zip";

/** 通用壳 0.3.29 编译出来的清单原件 */
const shellManifest = await readFile(join(import.meta.dirname, "fixtures", "shell-manifest.bin"));
const PROJECT = "01a22614-c1d3-707c-b4ca-de1869f5639b";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "aw-android-test-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=test", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
  await writeFile(join(dir, "signing.pem"), Buffer.concat([await readFile(join(dir, "key.pem")), await readFile(join(dir, "cert.pem"))]));
  vi.stubEnv("ANDROID_SIGN_PEM_FILE", join(dir, "signing.pem"));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const bytesOf = (apk: Buffer, e: ZipEntry) => {
  const raw = apk.subarray(e.dataOffset, e.dataOffset + e.compressedSize);
  return e.method === 0 ? raw : inflateRawSync(raw);
};

/** 造一个只有要紧几样东西的通用壳 */
async function fakeShell(path: string): Promise<void> {
  const packed = deflateRawSync(shellManifest);
  const zip = await ZipWriter.create(path);
  await zip.copy({ name: "AndroidManifest.xml", method: 8, crc: crc32(shellManifest), compressedSize: packed.length, size: shellManifest.length, dataOffset: 0 }, packed);
  await zip.addBuffer("META-INF/OLD.SF", Buffer.from("旧签名"));
  await zip.addBuffer("res/drawable-nodpi-v4/work_icon_layer.png", Buffer.from("占位底图"));
  await zip.addBuffer("res/mipmap-xxxhdpi-v4/work_icon.png", Buffer.from("占位方图"));
  await zip.addBuffer("lib/arm64-v8a/libactiwave_player_lib.so", Buffer.alloc(1234, 7));
  await zip.finish();
}

describe("rewriteManifest", () => {
  const work = { packageName: androidPackageOf(PROJECT), title: "海底两万里 & “鹦鹉螺号”", version: 21, hasIcon: true };

  it("换成作品的包名、名字、版本号、图标和横屏", () => {
    const before = new BinaryXml(shellManifest);
    const xml = new BinaryXml(rewriteManifest(shellManifest, work));
    const [manifest, app] = [xml.find("manifest")[0]!, xml.find("application")[0]!];
    expect(manifest.attr("package")?.text).toBe("ai.actiwave.work.w01a22614c1d3707cb4cade1869f5639b");
    expect(manifest.attr(ATTR.versionCode)?.data).toBe(21);
    expect(manifest.attr(ATTR.versionName)?.text).toBe("21");
    expect(app.attr(ATTR.label)?.text).toBe(work.title);
    expect(app.attr(ATTR.icon)?.data).not.toBe(before.find("application")[0]!.attr(ATTR.icon)?.data);
    expect(app.attr(ATTR.icon)?.data).toBe(before.find("meta-data").find((m) => m.attr(ATTR.name)?.text === "ai.actiwave.work_icon")!.attr(ATTR.resource)!.data);
    expect(xml.find("activity")[0]!.attr(ATTR.screenOrientation)?.data).toBe(6);
  });

  it("手机上必须唯一的标识都跟着包名换,类名不动", () => {
    const xml = new BinaryXml(rewriteManifest(shellManifest, work));
    const texts = xml.elements.flatMap((e) => e.attributes.map((a) => a.text ?? ""));
    expect([...new Set(texts.filter((t) => t.includes("ai.actiwave.player")))]).toEqual(["ai.actiwave.player.MainActivity"]);
    expect(texts).toContain(`${work.packageName}.fileprovider`);
    expect(texts).toContain(`${work.packageName}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`);
  });

  it("没有封面时留着凌波图标", () => {
    const icon = (buf: Buffer) => new BinaryXml(buf).find("application")[0]!.attr(ATTR.icon)?.data;
    expect(icon(rewriteManifest(shellManifest, { ...work, hasIcon: false }))).toBe(icon(shellManifest));
  });

  it("很长的作品名也写得进去", () => {
    const title = "很长的名字".repeat(40);
    expect(new BinaryXml(rewriteManifest(shellManifest, { ...work, title })).find("application")[0]!.attr(ATTR.label)?.text).toBe(title);
  });
});

describe("packageAndroid", () => {
  it("内容不压缩地放进安装包、换上封面图标、对齐,签名能验过", async () => {
    const [shell, out, contentDir] = [join(dir, "shell.apk"), join(dir, "out.apk"), join(dir, "content")];
    await fakeShell(shell);
    await mkdir(join(contentDir, "data"), { recursive: true });
    await writeFile(join(contentDir, "manifest.json"), "{}");
    const video = Buffer.alloc(3 * (1 << 20) + 17, 5); // 跨几个签名分块
    await writeFile(join(contentDir, "data", "片段.mp4"), video);
    await packageAndroid(shell, { contentDir, title: "作品", projectId: PROJECT, version: 3, icon: { layer: Buffer.from("底图"), square: Buffer.from("方图") } }, out);

    const apk = await readFile(out);
    const entries = new Map(readZip(apk).map((e) => [e.name, e]));
    expect([...entries.keys()].sort()).toEqual([
      "AndroidManifest.xml", "assets/content/data/片段.mp4", "assets/content/manifest.json",
      "lib/arm64-v8a/libactiwave_player_lib.so", "res/drawable-nodpi-v4/work_icon_layer.png", "res/mipmap-xxxhdpi-v4/work_icon.png",
    ]);
    expect(bytesOf(apk, entries.get("res/drawable-nodpi-v4/work_icon_layer.png")!).toString()).toBe("底图");
    expect(bytesOf(apk, entries.get("res/mipmap-xxxhdpi-v4/work_icon.png")!).toString()).toBe("方图");
    const clip = entries.get("assets/content/data/片段.mp4")!;
    expect(clip.method).toBe(0);
    expect(bytesOf(apk, clip).equals(video)).toBe(true);
    for (const e of entries.values()) {
      expect(crc32(bytesOf(apk, e))).toBe(e.crc);
      if (e.method === 0) expect(e.dataOffset % (e.name.endsWith(".so") ? 16384 : 4)).toBe(0);
    }
    expect(verifyV2(apk)).toBe(true);
    apk[clip.dataOffset + 100]! ^= 1;
    expect(verifyV2(apk)).toBe(false);
  });

  it("没有签名密钥就不出包,报错里不带文件内容", async () => {
    await expect(androidSigningKeyFromEnv({})).rejects.toThrow("还没有配置");
    await writeFile(join(dir, "bad.pem"), "-----BEGIN PRIVATE KEY-----\n机密\n");
    await expect(androidSigningKeyFromEnv({ ANDROID_SIGN_PEM_FILE: join(dir, "bad.pem") })).rejects.toThrow(/^安卓签名密钥读不出来[^机]*$/);
  });
});

describe("workIcon", () => {
  const cover = { meta: { coverUrl: "/api/files/p1/assets/cover.png" } };
  it("没有封面时没有图标", async () => {
    expect(await workIcon({ meta: { coverUrl: null } }, "http://toolbox")).toBeNull();
  });
  it("封面交给工具箱裁成底图和方图", async () => {
    const fetch = vi.fn(async (url: string) => new Response(new URL(url).searchParams.get("size")));
    vi.stubGlobal("fetch", fetch);
    const icon = await workIcon(cover, "http://toolbox/");
    expect([icon?.layer.toString(), icon?.square.toString()]).toEqual(["432", "192"]);
    expect(fetch.mock.calls[0]![0]).toBe("http://toolbox/ffmpeg/square?key=p1%2Fassets%2Fcover.png&size=432&inset=72");
    vi.unstubAllGlobals();
  });
  it("工具箱做不出来就让导出失败,不悄悄换成默认图标", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(workIcon(cover, "http://toolbox")).rejects.toThrow("工具箱返回 404");
    await expect(workIcon(cover, "")).rejects.toThrow("没有配置工具箱");
    vi.unstubAllGlobals();
  });
});

/** 照官方说明另写一遍的 v2 验签(不复用出包的代码);发壳时另有官方 apksigner 再验一次 */
function verifyV2(apk: Buffer): boolean {
  const eocd = apk.length - 22;
  const central = apk.readUInt32LE(eocd + 16);
  if (apk.toString("latin1", central - 16, central) !== "APK Sig Block 42") return false;
  const start = central - Number(apk.readBigUInt64LE(central - 24)) - 8;
  if (apk.readUInt32LE(start + 16) !== 0x7109871a) return false;
  const take = (buf: Buffer): [Buffer, Buffer] => [buf.subarray(4, 4 + buf.readUInt32LE(0)), buf.subarray(4 + buf.readUInt32LE(0))];
  const [signers] = take(apk.subarray(start + 20, central - 24));
  const [signer] = take(signers);
  const [signedData, afterData] = take(signer);
  const [signatures, afterSignatures] = take(afterData);
  const [publicKey] = take(afterSignatures);
  const [signature] = take(take(signatures)[0].subarray(4));
  if (!verify("sha256", signedData, createPublicKey({ key: publicKey, format: "der", type: "spki" }), signature)) return false;
  const [expected] = take(take(take(signedData)[0])[0].subarray(4));
  const tail = Buffer.from(apk.subarray(eocd));
  tail.writeUInt32LE(start, 16);
  const chunks: Buffer[] = [];
  for (const part of [apk.subarray(0, start), apk.subarray(central, eocd), tail]) {
    for (let at = 0; at < part.length; at += 1 << 20) {
      const chunk = part.subarray(at, at + (1 << 20));
      const head = Buffer.from([0xa5, 0, 0, 0, 0]);
      head.writeUInt32LE(chunk.length, 1);
      chunks.push(createHash("sha256").update(head).update(chunk).digest());
    }
  }
  const head = Buffer.from([0x5a, 0, 0, 0, 0]);
  head.writeUInt32LE(chunks.length, 1);
  return createHash("sha256").update(head).update(Buffer.concat(chunks)).digest().equals(expected);
}
