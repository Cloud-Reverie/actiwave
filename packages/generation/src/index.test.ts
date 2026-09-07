import { expect, it } from "vitest";
import { MockImageGenerator } from "./index";

it("Mock 生成返回 data URL 图片", async () => {
  const g = new MockImageGenerator();
  const { images } = await g.generate({ prompt: "民国侦探立绘" });
  expect(images).toHaveLength(1);
  expect(images[0]!.url).toMatch(/^data:image\/svg\+xml;base64,/);
});
