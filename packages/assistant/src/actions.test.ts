import { describe, expect, it } from "vitest";
import { actionNote, proposalOf, readActionRecord, type ActionRecord } from "./actions";

const record = (extra: Partial<ActionRecord> = {}): ActionRecord => ({ kind: "l10n_translate", callId: "c1", lang: "en", decision: "confirmed", ...extra });

describe("确认卡与动作轮(ADR-088)", () => {
  it("工具结果里认确认卡;形状不对的不认", () => {
    const action = { kind: "l10n_translate", lang: "en", langName: "英文", count: 3, chars: 20, batches: 2, estimateMpt: 1200, pool: { name: "创作池", balanceMpt: 5000 }, short: false };
    expect(proposalOf({ summary: "x", action })).toEqual(action);
    expect(proposalOf({ action: { ...action, count: "3" } })).toBeNull();
    expect(proposalOf(null)).toBeNull();
    expect(readActionRecord({ kind: "l10n_translate", callId: "c1", lang: "en", decision: "maybe" })).toBeNull();
    expect(readActionRecord(null)).toBeNull();
  });

  it("结果写成给模型的一句话:做完、取消、停止、打断、出错", () => {
    const spent = "1.2 点";
    expect(actionNote({ status: "completed", error: null, spent, record: record({ total: 5, done: 5, remaining: 0, issues: 1 }) }))
      .toBe("你上次提的补翻英文用户确认了,已经做完:译了 5 条;其中 1 条译文有提醒(引用或长度),用户可以在翻译页看;花了 1.2 点。新译文是 AI 译的、还没人确认。");
    expect(actionNote({ status: "cancelled", error: null, spent, record: record({ decision: "declined" }) })).toBe("你上次提的补翻英文,用户点了取消,没有翻。");
    expect(actionNote({ status: "cancelled", error: null, spent, record: record({ done: 2, remaining: 3 }) })).toContain("中途停了:停之前译了 2 条;还剩 3 条没译");
    expect(actionNote({ status: "interrupted", error: null, spent, record: record({ done: 2, remaining: 3 }) })).toContain("要接着译需要再提一次");
    expect(actionNote({ status: "failed", error: "点数不够", spent, record: record({ done: 0, remaining: 5 }) })).toContain("没做完:译了 0 条后出错(点数不够)");
  });
});
