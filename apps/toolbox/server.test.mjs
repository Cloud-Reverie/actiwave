import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, pathOfKey } from "./server.mjs";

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
