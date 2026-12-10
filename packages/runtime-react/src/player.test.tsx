import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { applyBundleLocalization, localeOf, type PlayBundle } from "@actiwave/runtime-core";
import { ActiwavePlayer } from "./player";

/** 原文中文、带英文叠加层的作品(ADR-074) */
function bundle(): PlayBundle {
  const source: PlayBundle = {
    schemaVersion: 1,
    meta: { title: "灯市", synopsis: "上元夜的一桩旧案。" },
    variables: [],
    codex: [],
    storylines: [{ id: "main", graph: { nodes: [{ id: "n0", kind: "start" }, { id: "n1", kind: "ending", shot: "s1" }], edges: [{ from: "n0", to: "n1" }] } }],
    shots: { s1: { id: "s1", beats: [], choices: [], effects: [] } },
  };
  const en = applyBundleLocalization(source, (k) => (({ "work/title": "Lantern Night", "work/synopsis": "An old case." }) as Record<string, string>)[k]);
  return { ...source, languages: { source: "zh", available: ["zh", "en"] }, locales: { en: localeOf(source, en) } };
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, " ");

describe("播放器内容语言(ADR-074)", () => {
  it("界面语言是英文且作品有英文:标题换成英文;中文界面显示原文", () => {
    expect(textOf(renderToStaticMarkup(<ActiwavePlayer bundle={bundle()} locale="en" />))).toContain("Lantern Night");
    const zh = textOf(renderToStaticMarkup(<ActiwavePlayer bundle={bundle()} locale="zh" />));
    expect(zh).toContain("灯市");
    expect(zh).not.toContain("Lantern Night");
  });

  it("作品没有这种语言:显示原文", () => {
    const { languages: _l, locales: _o, ...plain } = bundle();
    expect(textOf(renderToStaticMarkup(<ActiwavePlayer bundle={plain} locale="en" />))).toContain("灯市");
  });
});
