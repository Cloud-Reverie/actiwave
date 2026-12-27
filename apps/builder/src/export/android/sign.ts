import { X509Certificate, createHash, createPrivateKey, createPublicKey, sign, type KeyObject } from "node:crypto";
import { open, readFile, type FileHandle } from "node:fs/promises";

/**
 * APK 签名(v2 方案,ADR-099)。安卓 7(通用壳的最低版本)起系统只看这一种就够。
 * 官方 apksigner 要 Java:装进 builder 镜像,每次部署多传几十 MB;方案本身不大,用 node 自带的 crypto 直接实现。
 * 格式见 https://source.android.com/docs/security/features/apksigning/v2 。发壳时用官方 apksigner 验一遍(shell-release.yml)。
 *
 * 所有作品用同一把密钥:玩家手机只接受同一把密钥签的新版本,丢了密钥,已经装出去的作品就再也更新不了。
 */

export interface AndroidSigningKey {
  privateKey: KeyObject;
  certificate: X509Certificate;
}

/**
 * 读密钥:环境变量 ANDROID_SIGN_PEM_FILE 是文件路径,一个 PEM 文件里先后放着私钥和证书,
 * 由 scripts/install-android-signing.sh 在服务器上生成。没配就报错,不用临时密钥顶替。
 */
export async function androidSigningKeyFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<AndroidSigningKey> {
  const file = env.ANDROID_SIGN_PEM_FILE?.trim();
  if (!file) throw new Error("安卓签名密钥还没有配置,不能导出安卓版(在服务器上运行一次 scripts/install-android-signing.sh)");
  let key: AndroidSigningKey;
  try {
    const pem = await readFile(file);
    key = { privateKey: createPrivateKey(pem), certificate: new X509Certificate(pem) };
  } catch {
    // 不带原始报错:避免把密钥文件的内容带进任务的失败原因和日志
    throw new Error("安卓签名密钥读不出来:文件不存在、不可读或不是 PEM 格式");
  }
  if (key.privateKey.asymmetricKeyType !== "rsa") throw new Error("安卓签名密钥要用 RSA");
  if (!key.certificate.checkPrivateKey(key.privateKey)) throw new Error("安卓签名的私钥和证书不是一对");
  return key;
}

/** 证书的 SHA-256 指纹(公开信息,用来核对是不是同一把密钥) */
export function certificateFingerprint(certificate: X509Certificate): string {
  return createHash("sha256").update(certificate.raw).digest("hex");
}

/** RSASSA-PKCS1-v1_5 + SHA-256,内容按 1 MB 分块算 SHA-256 */
const ALGORITHM = 0x0103;
const CHUNK = 1 << 20;
const V2_BLOCK_ID = 0x7109871a;
const MAGIC = Buffer.from("APK Sig Block 42", "latin1");

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u64 = (n: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
/** 前面带长度的一段 */
const prefixed = (...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length), body]);
};

/** 给写好的 APK 签名:签名块插在文件内容和目录之间,目录往后挪 */
export async function signApk(path: string, key: AndroidSigningKey): Promise<void> {
  const file = await open(path, "r+");
  try {
    const { size } = await file.stat();
    const eocd = await readAt(file, size - 22, 22);
    if (eocd.readUInt32LE(0) !== 0x06054b50) throw new Error("APK 结尾不对(不应带注释)");
    const centralOffset = eocd.readUInt32LE(16);
    const central = await readAt(file, centralOffset, size - 22 - centralOffset);
    // 三段分别分块:文件内容、目录、结尾(结尾里「目录起点」按签名块的起点算,也就是现在的值)
    const digests = [...(await chunkDigests(centralOffset, (at, n) => readAt(file, at, n))), ...(await chunkDigests(central.length, async (at, n) => central.subarray(at, at + n))), ...(await chunkDigests(22, async () => eocd))];
    const digest = createHash("sha256").update(Buffer.from([0x5a])).update(u32(digests.length)).update(Buffer.concat(digests)).digest();

    const block = signingBlock(digest, key);
    if (size + block.length > 0xffffffff) throw new Error("作品太大,安装包超过 4 GB,安卓装不了");
    const tail = Buffer.from(eocd);
    tail.writeUInt32LE(centralOffset + block.length, 16);
    const rest = Buffer.concat([block, central, tail]);
    await file.write(rest, 0, rest.length, centralOffset);
  } finally {
    await file.close();
  }
}

async function chunkDigests(length: number, read: (at: number, size: number) => Promise<Buffer>): Promise<Buffer[]> {
  const out: Buffer[] = [];
  for (let at = 0; at < length; at += CHUNK) {
    const data = await read(at, Math.min(CHUNK, length - at));
    out.push(createHash("sha256").update(Buffer.from([0xa5])).update(u32(data.length)).update(data).digest());
  }
  return out;
}

function signingBlock(digest: Buffer, { privateKey, certificate }: AndroidSigningKey): Buffer {
  const signedData = Buffer.concat([
    prefixed(prefixed(u32(ALGORITHM), prefixed(digest))),
    prefixed(prefixed(certificate.raw)),
    prefixed(), // 没有附加属性
  ]);
  const signature = sign("sha256", signedData, privateKey);
  const publicKey = createPublicKey(privateKey).export({ type: "spki", format: "der" });
  const signer = prefixed(prefixed(signedData), prefixed(prefixed(u32(ALGORITHM), prefixed(signature))), prefixed(publicKey));
  const value = prefixed(signer);
  const pair = Buffer.concat([u64(4 + value.length), u32(V2_BLOCK_ID), value]);
  // 长度不含开头这 8 个字节,含结尾重复的长度和标记
  const size = u64(pair.length + 8 + MAGIC.length);
  return Buffer.concat([size, pair, size, MAGIC]);
}

async function readAt(file: FileHandle, at: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length);
  const { bytesRead } = await file.read(buf, 0, length, at);
  if (bytesRead !== length) throw new Error("APK 读取不完整");
  return buf;
}
