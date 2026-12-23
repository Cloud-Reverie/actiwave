/** Wiki 里写死的数字要和代码里真正生效的一样(ADR-094):改了规则忘了改文章,这里会红 */
import { describe, expect, it } from "vitest";
import { BOARD_BATCH_MAX } from "@actiwave/api";
import { ChoiceCard } from "@actiwave/dsl";
import { NO_FACTS, articleText, wikiArticle } from "@actiwave/wiki";
import { UPLOAD_RULES } from "../assets/assets.service";

const text = (slug: string) => articleText(wikiArticle(slug)!, NO_FACTS);
const MB = 1024 * 1024;

describe("Wiki 里的数字和规则对得上", () => {
  it("上传的大小", () => {
    const max = (kind: string) => {
      const sizes = new Set(Object.values(UPLOAD_RULES).filter((r) => r.kind === kind).map((r) => r.maxBytes / MB));
      expect(sizes.size, `${kind} 只有一个上限`).toBe(1);
      return [...sizes][0];
    };
    expect(text("upload-limits")).toContain(`图片最大 ${max("image")} MB，视频最大 ${max("video")} MB，音频最大 ${max("audio")} MB`);
    expect(text("voice-and-music")).toContain(`每个最大 ${max("audio")} MB`);
  });

  it("一次最多出多少拍", () => {
    expect(text("first-frames") + text("make-videos")).toContain(`一次最多出 ${BOARD_BATCH_MAX} 拍`);
  });

  it("一张选择卡几个选项", () => {
    const options = ChoiceCard.shape.options;
    const allowed = [1, 2, 3, 4, 5, 6].filter((n) => !options.safeParse(Array.from({ length: n }, () => null)).error!.issues.some((i) => i.path.length === 0));
    expect(text("choice-and-variable")).toContain(`一张卡有 ${allowed[0]} 到 ${allowed.at(-1)} 个选项`);
  });
});
