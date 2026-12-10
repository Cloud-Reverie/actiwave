import { describe, expect, it } from "vitest";
import { WorksListItemSchema, workListingIn, type WorksListItem } from "./works";

const work = (over: Partial<WorksListItem> = {}): WorksListItem => ({
  id: "01a2618f-164f-7758-8d1e-df6995851858",
  title: "雾都疑云",
  synopsis: "民国上海的一桩委托。",
  coverUrl: "/api/files/cover-zh.jpg",
  author: { id: "01a2618f-164f-7758-8d1e-df6995851859", nickname: "作者" },
  latestVersion: 2,
  publishedAt: "2026-12-10T00:00:00.000Z",
  downloads: [],
  remixable: false,
  remixSource: null,
  languages: { source: "zh", available: ["zh", "en"] },
  locales: { en: { title: "Fog City Mystery", synopsis: "A case in old Shanghai.", coverUrl: "/api/files/cover-en.jpg" } },
  ...over,
});

describe("作品库条目按语言显示(ADR-074 第 5 期)", () => {
  it("英文界面取英文三项,地区代码回退到 en", () => {
    expect(workListingIn(work(), "en")).toEqual({ lang: "en", title: "Fog City Mystery", synopsis: "A case in old Shanghai.", coverUrl: "/api/files/cover-en.jpg" });
    expect(workListingIn(work(), "en-US").title).toBe("Fog City Mystery");
  });

  it("中文界面、作品没有这种语言、只有原文的作品:显示原文", () => {
    expect(workListingIn(work(), "zh")).toMatchObject({ lang: "zh", title: "雾都疑云", coverUrl: "/api/files/cover-zh.jpg" });
    expect(workListingIn(work(), "ja").title).toBe("雾都疑云");
    expect(workListingIn(work({ languages: null, locales: {} }), "en")).toMatchObject({ lang: undefined, title: "雾都疑云" });
  });

  it("这种语言没换的项用原文", () => {
    const shown = workListingIn(work({ locales: { en: { title: "Fog City Mystery" } } }), "en");
    expect(shown).toMatchObject({ title: "Fog City Mystery", synopsis: "民国上海的一桩委托。", coverUrl: "/api/files/cover-zh.jpg" });
  });

  it("旧服务端没有语言字段:解析时补上缺省", () => {
    const { languages: _l, locales: _o, ...old } = work();
    expect(WorksListItemSchema.parse(old)).toMatchObject({ languages: null, locales: {} });
  });
});
