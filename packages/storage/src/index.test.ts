import { beforeEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalDiskStorage } from "./index";

let root: string;
let s: LocalDiskStorage;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "actiwave-storage-"));
  s = new LocalDiskStorage(root, "/api/files");
});

it("put/get 往返 + publicUrl", async () => {
  await s.put("p1/tmp/a.png", new Uint8Array([1, 2, 3]));
  expect(await s.get("p1/tmp/a.png")).toEqual(new Uint8Array([1, 2, 3]));
  expect(s.publicUrl("p1/tmp/a.png")).toBe("/api/files/p1/tmp/a.png");
});

it("move 转正:旧 key 失效,新 key 可读", async () => {
  await s.put("p1/tmp/a.png", new Uint8Array([9]));
  await s.move("p1/tmp/a.png", "p1/assets/a.png");
  expect(await s.get("p1/assets/a.png")).toEqual(new Uint8Array([9]));
  await expect(s.get("p1/tmp/a.png")).rejects.toThrow();
});

it("key 含 .. 拒绝(路径穿越防护)", async () => {
  await expect(s.put("../escape", new Uint8Array())).rejects.toThrow("非法存储 key");
});
