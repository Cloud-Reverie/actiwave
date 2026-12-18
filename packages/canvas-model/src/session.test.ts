import { describe, expect, it } from "vitest";
import { Shot } from "@actiwave/dsl";
import { joinShotDoc, type ShotDoc } from "./doc";
import { applyOp, replayOps, type ShotOp } from "./ops";
import { dismiss, edit, hasUnsaved, keepMineFor, openSession, rebase, recordServerStep, redo, settle, takeBatch, undo, type EditSession } from "./session";

function shot(): ShotDoc {
  return joinShotDoc(Shot.parse({
    id: "s1",
    beats: [
      { id: "b1", description: "推门", dialogue: [{ id: "l1", speaker: "旁白", text: "夜深了" }] },
      { id: "b2", description: "灯亮" },
    ],
  }));
}

const setDesc = (beat: string, old: string, value: string): ShotOp => ({ op: "set", target: { kind: "beat", beat }, field: "description", old, value });
const desc = (s: Shot, i: number) => s.beats[i]!.description;

/** 模拟服务端:在 server 内容上重放这一批 */
function serve(server: { shot: ShotDoc; revision: number }, batch: { batchId: string; ops: ShotOp[] }) {
  const r = replayOps(server.shot, batch.ops);
  if (r.changed) { server.shot = r.shot; server.revision += 1; }
  return { batchId: batch.batchId, revision: server.revision, shot: server.shot, outcomes: r.outcomes };
}

describe("编辑会话:自动保存", () => {
  it("改动先进没发出的队列,画面马上变;连续打字的同一字段并成一个操作", () => {
    let s = openSession(shot(), 3);
    s = edit(s, [setDesc("b1", "推门", "推")], { undoKey: "b1/description" }).session;
    s = edit(s, [setDesc("b1", "推", "推开门")], { undoKey: "b1/description" }).session;
    expect(desc(s.view, 0)).toBe("推开门");
    expect(s.pending).toEqual([setDesc("b1", "推门", "推开门")]);
    expect(s.undo).toHaveLength(1);
    expect(hasUnsaved(s)).toBe(true);
    // 改回原样:两个操作抵消
    s = edit(s, [setDesc("b1", "推开门", "推门")], { undoKey: "b1/description" }).session;
    expect(s.pending).toEqual([]);
    expect(s.undo).toEqual([]);
  });

  it("同一时间只有一批在路上;回包后以库里的内容为基线,没发出的在上面重放", () => {
    const server = { shot: shot(), revision: 3 };
    let s = openSession(server.shot, 3);
    s = edit(s, [setDesc("b1", "推门", "猛地推门")]).session;
    const first = takeBatch(s, "batch-1");
    s = first.session;
    expect(first.batch?.ops).toHaveLength(1);
    expect(takeBatch(s, "batch-2").batch).toBeUndefined();
    s = edit(s, [setDesc("b2", "灯亮", "灯灭")]).session;
    s = settle(s, serve(server, first.batch!));
    expect(s.revision).toBe(4);
    expect(s.inflight).toBeUndefined();
    expect(s.pending).toEqual([setDesc("b2", "灯亮", "灯灭")]);
    expect([desc(s.view, 0), desc(s.view, 1)]).toEqual(["猛地推门", "灯灭"]);
    const second = takeBatch(s, "batch-2");
    s = settle(second.session, serve(server, second.batch!));
    expect(hasUnsaved(s)).toBe(false);
    expect(s.view).toEqual(server.shot);
  });

  it("别处写进来的不同字段自动合并;同一个字段撞上了列成冲突,可以保留我的或用现在的", () => {
    const server = { shot: shot(), revision: 3 };
    let s = openSession(server.shot, 3);
    s = edit(s, [setDesc("b1", "推门", "猛地推门"), setDesc("b2", "灯亮", "灯灭")]).session;
    // 另一个标签页改了第一拍
    server.shot = applyOp(server.shot, setDesc("b1", "推门", "轻轻推门")).shot;
    server.revision = 4;
    s = rebase(s, server.shot, server.revision);
    expect(desc(s.view, 0)).toBe("轻轻推门");
    expect(desc(s.view, 1)).toBe("灯灭");
    expect(s.pending).toEqual([setDesc("b2", "灯亮", "灯灭")]);
    expect(s.conflicts).toHaveLength(1);
    expect(s.conflicts[0]!.current).toBe("轻轻推门");

    const mine = keepMineFor(s, s.conflicts[0]!.id).session;
    expect(mine.conflicts).toEqual([]);
    expect(desc(mine.view, 0)).toBe("猛地推门");
    expect(mine.pending).toContainEqual(setDesc("b1", "轻轻推门", "猛地推门"));

    const theirs = dismiss(s, s.conflicts[0]!.id);
    expect(theirs.conflicts).toEqual([]);
    expect(desc(theirs.view, 0)).toBe("轻轻推门");
  });

  it("回包丢了:同一批原样重发,服务端认出来;等回包期间拿到了更新的内容,基线不往回退", () => {
    const server = { shot: shot(), revision: 3 };
    let s = openSession(server.shot, 3);
    s = edit(s, [setDesc("b1", "推门", "猛地推门")]).session;
    const t = takeBatch(s, "batch-1");
    s = t.session;
    const result = serve(server, t.batch!); // 服务端存下了,但回包丢了
    // 页面从别处拿到了最新内容(已经含这一批):在路上的操作重放是「已经是这样」,不算冲突
    server.shot = applyOp(server.shot, setDesc("b2", "灯亮", "灯闪")).shot;
    server.revision = 5;
    s = rebase(s, server.shot, server.revision);
    expect(s.conflicts).toEqual([]);
    expect(desc(s.view, 0)).toBe("猛地推门");
    expect(s.inflight?.batchId).toBe("batch-1");
    // 旧的回包这时才到:基线留在 5
    s = settle(s, result);
    expect(s.revision).toBe(5);
    expect(desc(s.view, 1)).toBe("灯闪");
    expect(hasUnsaved(s)).toBe(false);
  });

  it("被拒绝的操作列出来,不进队列", () => {
    const server = { shot: shot(), revision: 3 };
    let s = openSession(server.shot, 3);
    s = edit(s, [{ op: "set", target: { kind: "beat", beat: "b2" }, field: "video", value: { assetId: "x" } }]).session;
    const t = takeBatch(s, "batch-1");
    s = settle(t.session, { batchId: "batch-1", revision: 3, shot: server.shot, outcomes: [{ status: "rejected", rule: "asset", message: "素材不可用" }] });
    expect(s.rejections).toMatchObject([{ rule: "asset", message: "素材不可用" }]);
    expect(s.view.beats[1]!.video).toBeUndefined();
    expect(dismiss(s, s.rejections[0]!.id).rejections).toEqual([]);
  });

  it("页面拿错旧值的改动在画面上就执行不了:不进队列,报给页面", () => {
    const s = openSession(shot(), 3);
    const r = edit(s, [setDesc("b1", "别的", "猛地推门")]);
    expect(r.session).toBe(s);
    expect(r.refused[0]!.outcome).toEqual({ status: "conflict", current: "推门" });
  });
});

describe("编辑会话:撤销重做", () => {
  const insertBeat: ShotOp = { op: "insert", list: { kind: "beats" }, item: { id: "b3", description: "回头", durationMs: 3000, dialogue: [] }, after: "b2" };

  it("撤销发出逆操作,重做再做一遍;新的改动清空重做栈", () => {
    let s: EditSession = openSession(shot(), 1);
    s = edit(s, [insertBeat]).session;
    s = edit(s, [setDesc("b1", "推门", "猛地推门")]).session;
    s = undo(s).session;
    expect(desc(s.view, 0)).toBe("推门");
    expect(s.view.beats).toHaveLength(3);
    s = undo(s).session;
    expect(s.view.beats).toHaveLength(2);
    expect(s.pending).toEqual([]); // 加了又删、改了又改回:净效果为零
    s = redo(s).session;
    expect(s.view.beats.map((b) => b.id)).toEqual(["b1", "b2", "b3"]);
    s = edit(s, [setDesc("b2", "灯亮", "灯灭")]).session;
    expect(s.redo).toEqual([]);
    expect(redo(s).session).toBe(s);
  });

  it("别处改过的字段撤不动:报给页面,不覆盖别人的改动", () => {
    const server = { shot: shot(), revision: 1 };
    let s = openSession(server.shot, 1);
    s = edit(s, [setDesc("b1", "推门", "猛地推门")]).session;
    const t = takeBatch(s, "batch-1");
    s = settle(t.session, serve(server, t.batch!));
    server.shot = applyOp(server.shot, setDesc("b1", "猛地推门", "缓缓推门")).shot;
    server.revision += 1;
    s = rebase(s, server.shot, server.revision);
    const r = undo(s);
    expect(r.refused[0]!.outcome).toEqual({ status: "conflict", current: "缓缓推门" });
    expect(desc(r.session.view, 0)).toBe("缓缓推门");
  });

  it("这个页面发起、服务端写入的一步(AI 写提示词):内容靠 rebase 拿到,操作进撤销栈,撤销发逆操作", () => {
    const server = { shot: shot(), revision: 1 };
    let s = openSession(server.shot, 1);
    s = edit(s, [setDesc("b2", "灯亮", "灯灭")]).session;
    const written: ShotOp = { op: "set", target: { kind: "beat", beat: "b1" }, field: "videoprompt", value: { src: "ai", text: "推门而入", writtenAt: "t" } };
    server.shot = applyOp(server.shot, written).shot;
    server.revision += 1;
    s = recordServerStep(rebase(s, server.shot, server.revision), [written]);
    expect(s.view.beats[0]!.videoprompt?.text).toBe("推门而入");
    expect(s.pending).toEqual([setDesc("b2", "灯亮", "灯灭")]); // 服务端写入的不再发一次
    expect(s.redo).toEqual([]);
    s = undo(s).session;
    expect(s.view.beats[0]!.videoprompt).toBeUndefined();
    expect(s.pending[s.pending.length - 1]).toEqual({ op: "set", target: { kind: "beat", beat: "b1" }, field: "videoprompt", old: { src: "ai", text: "推门而入", writtenAt: "t" } });
    expect(recordServerStep(s, [])).toBe(s);
  });
});
