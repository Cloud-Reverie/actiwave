import { describe, expect, it } from "vitest";
import { BACKDROP_PROMPT_LIMIT } from "./backdrop-prompt";
import { ROUTE_MAP_PROMPT_GUARD, routeMapPrompt } from "./route-map-prompt";

const base = {
  title: "海底两万里",
  synopsis: "登上一艘谁也没见过的潜艇。",
  stylePrompt: "复古铜版画,深海青绿",
  places: [{ title: "海底森林", look: "成片的海藻,光从上面照下来" }, { title: "采珠场" }],
};

describe("选路页地图的提示词(ADR-097)", () => {
  it("写明 16:9、有几处地方和各处的样子,画风与故事都在,护栏在最后", () => {
    const p = routeMapPrompt({ ...base, note: "北边是冰原" });
    expect(p).toContain("16:9 横幅(1536×864)");
    expect(p).toContain("分得出 2 处地方");
    expect(p).toContain("海底森林(成片的海藻,光从上面照下来);采珠场");
    expect(p).toContain("画风:复古铜版画");
    expect(p).toContain("故事:登上一艘");
    expect(p).toContain("作者补充:北边是冰原");
    expect(p.endsWith(ROUTE_MAP_PROMPT_GUARD)).toBe(true);
  });

  it("没有放进路线的章、没写画风和故事时,那几段不写", () => {
    const p = routeMapPrompt({ title: "空", places: [], synopsis: null, stylePrompt: "" });
    expect(p).not.toContain("处地方");
    expect(p).not.toContain("画风:");
    expect(p).not.toContain("故事:");
  });

  it("再长也不超过渠道上限,护栏留得住", () => {
    const long = "很长的话".repeat(200);
    const p = routeMapPrompt({ title: long, synopsis: long, stylePrompt: long, note: long, places: Array.from({ length: 30 }, () => ({ title: long, look: long })) });
    expect(p.length).toBeLessThanOrEqual(BACKDROP_PROMPT_LIMIT);
    expect(p.endsWith(ROUTE_MAP_PROMPT_GUARD)).toBe(true);
  });
});
