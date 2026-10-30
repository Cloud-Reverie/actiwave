import { describe, expect, it } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStorage, FakeStorage, LocalDiskStorage } from "./index";

/** 两实现跑同一套语义测试:换后端不改业务代码(ADR-025 抽象完整性) */
const cases: Array<{ name: string; make: () => Promise<LocalDiskStorage | FakeStorage> }> = [
  {
    name: "LocalDiskStorage",
    make: async () => new LocalDiskStorage(await mkdtemp(join(tmpdir(), "actiwave-storage-"))),
  },
  { name: "FakeStorage", make: async () => new FakeStorage() },
];

describe("StorageAdapter 通用语义", () => {
  for (const { name, make } of cases) {
    describe(name, () => {
      it("put/get 往返 + publicUrl", async () => {
        const s = await make();
        await s.put("p1/assets/a.png", new Uint8Array([1, 2, 3]));
        expect(await s.get("p1/assets/a.png")).toEqual(new Uint8Array([1, 2, 3]));
        expect(s.publicUrl("p1/assets/a.png")).toMatch(/a\.png$/);
      });

      it("不可变 put 可幂等重写相同内容,拒绝覆盖不同内容;目录与摘要准确", async () => {
        const s = await make(); await s.put('immutable.png', new Uint8Array([1,2])); await s.put('immutable.png', new Uint8Array([1,2]));
        await expect(s.put('immutable.png', new Uint8Array([3]))).rejects.toThrow(/不可变/);
        expect(await s.inspect('immutable.png')).toMatchObject({size:2,mime:'image/png'});
        const keys=[];for await(const key of s.listKeys())keys.push(key);expect(keys).toEqual(['immutable.png']);
      });

      it("get 不存在的 key 报错", async () => {
        const s = await make();
        await expect(s.get("nope.bin")).rejects.toThrow();
      });

      it('流式写入和范围读取保持摘要,中断或超限不留下可读文件', async () => {
        const s = await make();
        async function* chunks() { yield Buffer.from('0123'); yield Buffer.from('456789'); }
        const metadata = await s.putStream('stream.mp4', chunks());
        expect(metadata).toMatchObject({ size: 10, mime: 'video/mp4' });
        expect(await s.inspect('stream.mp4')).toEqual(metadata);
        const read: Buffer[] = []; for await (const chunk of s.readStream('stream.mp4', { start: 3, end: 6 })) read.push(chunk);
        expect(Buffer.concat(read).toString()).toBe('3456');
        await expect(s.putStream('overflow.zip', chunks(), { maxBytes: 5 })).rejects.toThrow(/上限/);
        await expect(s.stat('overflow.zip')).rejects.toThrow();
        async function* interrupted() { yield Buffer.from('partial'); throw new Error('断线'); }
        await expect(s.putStream('abort.zip', interrupted())).rejects.toThrow('断线');
        await expect(s.stat('abort.zip')).rejects.toThrow();
        const keys=[]; for await(const key of s.listKeys()) keys.push(key);
        expect(keys).toEqual(['stream.mp4']);
        await expect(s.putStream('stream.mp4', (async function*() { yield Buffer.from('different'); })())).rejects.toThrow(/不可变/);
      });

      it("copy 保留旧 URL,新旧内容一致", async () => {
        const s = await make();
        await s.put("p1/tmp/x.png", new Uint8Array([9]));
        await s.copy("p1/tmp/x.png", "p1/assets/x.png");
        expect(await s.get("p1/assets/x.png")).toEqual(new Uint8Array([9]));
        expect(await s.get("p1/tmp/x.png")).toEqual(new Uint8Array([9]));
      });

      it("move 转正:旧 key 失效,新 key 可读", async () => {
        const s = await make();
        await s.put("p1/tmp/x.png", new Uint8Array([9]));
        await s.move("p1/tmp/x.png", "p1/assets/x.png");
        expect(await s.get("p1/assets/x.png")).toEqual(new Uint8Array([9]));
        await expect(s.get("p1/tmp/x.png")).rejects.toThrow();
      });

      it("delete 幂等:存在则删,不存在不报错", async () => {
        const s = await make();
        await s.put("p1/assets/y.png", new Uint8Array([1]));
        await s.delete("p1/assets/y.png");
        await expect(s.get("p1/assets/y.png")).rejects.toThrow();
        await expect(s.delete("p1/assets/y.png")).resolves.toBeUndefined();
      });

      it("key 含 .. 拒绝(路径穿越防护)", async () => {
        const s = await make();
        await expect(s.put("../escape", new Uint8Array())).rejects.toThrow("非法存储 key");
      });
    });
  }
});

describe("createStorage 工厂", () => {
  it("默认 local 后端,可显式指定目录", async () => {
    const dir = await mkdtemp(join(tmpdir(), "actiwave-factory-"));
    await writeFile(join(dir, "probe.txt"), "hi");
    const s = createStorage({ STORAGE_DIR: dir });
    expect(s.name).toBe("local-disk");
    expect(await s.get("probe.txt")).toEqual(new Uint8Array([0x68, 0x69]));
  });

  it("未配置时回落到 cwd 约定目录", () => {
    expect(createStorage({}).name).toBe("local-disk");
  });

  it("未知后端报配置错误(S3 系预留尚未接入)", () => {
    expect(() => createStorage({ STORAGE_BACKEND: "s3" })).toThrow(/S3/);
  });
});
