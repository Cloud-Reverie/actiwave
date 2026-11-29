import { describe, expect, it } from "vitest";
import { emptyProgress, newGame, recordProgress, transition, type EngineEvent, type EngineState, type PlayProgress, type RecapCommand } from "@actiwave/runtime-core";
import { labBundle } from "../lab/fixture";
import { chapterExploration, chapterHeading, chapterNewCodex, chapterNo, currentChapter, recapQuoteViews, zhNumber } from "./recap";
import { stringsFor } from "./strings";

const zh = stringsFor("zh");
const en = stringsFor("en");

/** 从开局按事件一路玩下去，返回最后的状态、指令与进度 */
function play(bundle: ReturnType<typeof labBundle>, events: EngineEvent[]) {
  let step = newGame(bundle);
  let progress: PlayProgress = recordProgress(emptyProgress(), null, { type: "START" }, step.state, bundle);
  for (const event of events) {
    const before: EngineState = step.state;
    step = transition(before, event, bundle);
    progress = recordProgress(progress, before, event, step.state, bundle);
  }
  return { ...step, progress };
}

const TO_RECAP: EngineEvent[] = [{ type: "ADVANCE" }, { type: "ADVANCE" }, { type: "SELECT_OPTION", optionId: "optA" }];

describe("章节结算页的数据（ADR-064 E5）", () => {
  const bundle = labBundle({ recap: "voice", codex: "live" });

  it("实验台样例：s1 选「随她上楼」跨章出第一章结算，评语按变量挑（腰牌那句没满足）", () => {
    const { state, commands } = play(bundle, TO_RECAP);
    expect(state.phase).toBe("recap");
    const cmd = commands.at(-1) as RecapCommand;
    expect(cmd).toMatchObject({ type: "SHOW_RECAP", chapter: "ch1", index: 0, title: "宫门", after: "next", nextChapter: "ch2" });
    expect(cmd.quotes.map((q) => q.text)).toEqual(["你肯来，说明你还记得三年前的事。", "她来了。我还没想好第一句话。"]);
  });

  it("评语 → 头像、名字、配音；说话人不在发布包里、台词为空的跳过", () => {
    const views = recapQuoteViews(bundle, [
      { speaker: "su", text: "信是我写的。", voice: { url: "/v.wav", ms: 1200 } },
      { speaker: "ghost", text: "我不在设定集里。" },
      { speaker: "lin", text: "  " },
      { speaker: "lin", text: "她来了。" },
    ]);
    expect(views).toEqual([
      { speaker: "su", name: "苏绾", portraitUrl: bundle.codex.find((e) => e.id === "su")!.portraitUrl, text: "信是我写的。", voice: { url: "/v.wav", ms: 1200 } },
      { speaker: "lin", name: "林照", portraitUrl: bundle.codex.find((e) => e.id === "lin")!.portraitUrl, text: "她来了。" },
    ]);
  });

  it("本章探索：只算这条线走得到、归这一章的幕（不含结局）；走过的幕里没选过的选项都算", () => {
    const { progress } = play(bundle, TO_RECAP);
    // 第一章：s1（endB 是结局不算）；选了 optA，optB、optC 没选过
    expect(chapterExploration(bundle, progress, "main", "ch1")).toEqual({ visited: 1, total: 1, untried: 2 });
    // 第二章：s2 还没进
    expect(chapterExploration(bundle, progress, "main", "ch2")).toEqual({ visited: 0, total: 1, untried: 0 });
    // 没有这条线、这一章在线上没有幕：不显示
    expect(chapterExploration(bundle, progress, "nope", "ch1")).toBeNull();
    expect(chapterExploration(bundle, progress, "main", "ch9")).toBeNull();
  });

  it("新收入图鉴：最早在这一章看过的拍里收录的条目（按章序，重看后面的章也不改归属）", () => {
    const { progress } = play(bundle, [...TO_RECAP, { type: "CONTINUE" }, { type: "ADVANCE" }]);
    // 第一章 s1：宫门、苏绾、腰牌，旁白提到的「上元」；第二章 s2：灯市、林照（林照在 s1 没出现）
    expect(chapterNewCodex(bundle, progress, 0).map((e) => e.id)).toEqual(["palace", "su", "token", "lantern"]);
    expect(chapterNewCodex(bundle, progress, 1).map((e) => e.id)).toEqual(["street", "lin"]);
    // 第二章的拍再看一遍第一章就有的条目，不会挪到第二章
    const again = { ...progress, seenBeats: [...progress.seenBeats].reverse() };
    expect(chapterNewCodex(bundle, again, 1).map((e) => e.id)).toEqual(["street", "lin"]);
  });

  it("图鉴没开（作品不显示图鉴）、章序越界：没有新收入", () => {
    const plain = labBundle({ recap: "text" });
    const { progress } = play(plain, TO_RECAP);
    expect(chapterNewCodex(plain, progress, 0)).toEqual([]);
    expect(chapterNewCodex(bundle, progress, -1)).toEqual([]);
  });

  it("章序与章名：中文用汉字（十、二十一），英文用数字", () => {
    expect([1, 2, 9, 10, 11, 19, 20, 21, 30].map(zhNumber)).toEqual(["一", "二", "九", "十", "十一", "十九", "二十", "二十一", "三十"]);
    expect(chapterNo(zh, 0)).toBe("第一章");
    expect(chapterHeading(zh, 1, "灯楼")).toBe("第二章　灯楼");
    expect(chapterHeading(en, 1, "Lantern Tower")).toBe("Chapter 2 · Lantern Tower");
  });

  it("顶栏章名：分镜所在章；没有章节的作品、没分章的分镜为 null", () => {
    expect(currentChapter(bundle, "s2")).toEqual({ index: 1, title: "灯楼" });
    expect(currentChapter(bundle, "endB")).toEqual({ index: 0, title: "宫门" });
    expect(currentChapter(labBundle(), "s2")).toBeNull();
    expect(currentChapter(bundle, undefined)).toBeNull();
  });
});
