import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, pathOfKey } from "./server.mjs";
import { chunksOf } from "./speech.mjs";

test("pathOfKey 拒绝越界与非视频", () => {
  const root = "/storage";
  assert.equal(pathOfKey("p1/assets/a.mp4", root), "/storage/p1/assets/a.mp4");
  for (const bad of ["../etc/passwd.mp4", "/abs.mp4", "p/../x.mp4", "p//x.mp4", "a.jpg", "", "a\\b.mp4", null])
    assert.equal(pathOfKey(bad, root), null, String(bad));
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
test("截出首帧 JPEG", { skip: !hasFfmpeg && "本机没有 ffmpeg" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "toolbox-"));
  mkdirSync(join(root, "p"));
  // 首帧纯红、之后纯蓝:截到的必须是红
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "color=red:s=320x180:d=0.04",
    "-f", "lavfi", "-i", "color=blue:s=320x180:d=1", "-filter_complex", "[0][1]concat=n=2:v=1",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", join(root, "p/v.mp4")]);
  assert.equal(r.status, 0, r.stderr?.toString());
  const server = createApp({ root }).listen(0);
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/ffmpeg/frame?key=p/v.mp4`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/jpeg");
    const jpeg = Buffer.from(await res.arrayBuffer());
    assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8]);
    const px = spawnSync("ffmpeg", ["-loglevel", "error", "-f", "jpeg_pipe", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-vf", "crop=2:2:160:90", "pipe:1"], { input: jpeg });
    const [red, , blue] = px.stdout;
    assert.ok(red > 200 && blue < 60, `像素 ${[...px.stdout]}`);
    assert.equal((await fetch(`http://127.0.0.1:${port}/ffmpeg/frame?key=p/missing.mp4`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/ffmpeg/frame?key=../x.mp4`)).status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
  } finally {
    server.close();
  }
});

test("图片裁成方形 PNG,留边的一圈也有画面", { skip: !hasFfmpeg && "本机没有 ffmpeg" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "toolbox-"));
  mkdirSync(join(root, "p"));
  // 横图:左右各四分之一是蓝,中间一半是红。居中裁方形只该剩红的
  const r = spawnSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "color=blue:s=1600x800:d=0.04",
    "-vf", "drawbox=x=400:y=0:w=800:h=800:color=red:t=fill", "-frames:v", "1", join(root, "p/cover.png")]);
  assert.equal(r.status, 0, r.stderr?.toString());
  const server = createApp({ root }).listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}/ffmpeg/square`;
    const pixels = async (query, size) => {
      const res = await fetch(`${base}?key=p/cover.png&${query}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("content-type"), "image/png");
      const png = Buffer.from(await res.arrayBuffer());
      const raw = spawnSync("ffmpeg", ["-loglevel", "error", "-f", "png_pipe", "-i", "pipe:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { input: png }).stdout;
      assert.equal(raw.length, size * size * 3);
      return (x, y) => [...raw.subarray((y * size + x) * 3, (y * size + x) * 3 + 3)];
    };
    const plain = await pixels("size=192", 192);
    for (const [x, y] of [[3, 3], [188, 188], [96, 96]]) assert.ok(plain(x, y)[0] > 200 && plain(x, y)[2] < 60, `${plain(x, y)}`);
    const layer = await pixels("size=432&inset=72", 432);
    assert.ok(layer(80, 216)[0] > 200, "露出的方形是红的");
    assert.ok(layer(20, 216)[2] > 200, "左边一圈接着画封面原来的内容");
    assert.ok(layer(216, 10)[0] > 150, "上边一圈是模糊版,不是黑的");
    for (const bad of ["size=0", "size=5000", "size=100&inset=50", "size=abc"]) assert.equal((await fetch(`${base}?key=p/cover.png&${bad}`)).status, 400, bad);
    assert.equal((await fetch(`${base}?key=p/a.mp4&size=100`)).status, 400);
  } finally {
    server.close();
  }
});

test("听写:长声音在安静处切开,首尾相接不漏", () => {
  const rate = 16_000;
  const samples = new Float32Array(70 * rate).fill(0.5);
  samples.fill(0, 25 * rate, 25.2 * rate); // 第 25 秒有一小段安静
  const chunks = chunksOf(samples);
  assert.equal(chunks[0][0], 0);
  assert.ok(chunks[0][1] >= 25 * rate && chunks[0][1] <= 25.2 * rate, String(chunks[0]));
  chunks.forEach(([from, to], i) => { assert.ok(to - from <= 28 * rate); if (i) assert.equal(from, chunks[i - 1][1]); });
  assert.equal(chunks.at(-1)[1], samples.length);
  assert.deepEqual(chunksOf(new Float32Array(8 * rate)), [[0, 8 * rate]]);
  assert.deepEqual(chunksOf(new Float32Array(0)), []);
});

test("听写接口:没有音轨直接是空的,有音轨才交给模型;同时只跑一个", { skip: !hasFfmpeg && "本机没有 ffmpeg" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "toolbox-"));
  mkdirSync(join(root, "p"));
  const video = ["-f", "lavfi", "-i", "color=red:s=64x64:d=1"];
  for (const [name, args] of [["silent", video], ["sound", [...video, "-f", "lavfi", "-i", "sine=d=1", "-c:a", "aac"]]])
    assert.equal(spawnSync("ffmpeg", ["-loglevel", "error", ...args, "-pix_fmt", "yuv420p", join(root, `p/${name}.mp4`)]).status, 0);
  let release, heard = [];
  const transcribe = (pcm) => { heard.push(pcm.length); return new Promise((ok) => (release = () => ok(Buffer.from('{"tokens":[["好",120]]}')))); };
  const server = createApp({ root, transcribe }).listen(0);
  try {
    const at = (name) => fetch(`http://127.0.0.1:${server.address().port}/speech/tokens?key=p/${name}.mp4`);
    assert.deepEqual(await (await at("silent")).json(), { ms: 0, tokens: [] });
    assert.deepEqual(heard, []);
    const first = at("sound");
    while (!release) await new Promise((r) => setTimeout(r, 20));
    assert.ok(Math.abs(heard[0] - 32_000) < 3_000, `${heard[0]} 字节应该约是 1 秒`);
    assert.equal((await at("sound")).status, 503);
    release();
    assert.deepEqual(await (await first).json(), { tokens: [["好", 120]] });
  } finally {
    server.close();
  }
});
