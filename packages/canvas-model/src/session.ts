/**
 * 编辑会话(ADR-080):页面里保留一份服务端已确认的内容、一批在路上的操作和一串还没发出的操作;
 * 画面上看到的是「已确认内容 + 在路上的 + 没发出的」按顺序重放的结果。全部纯函数,页面只管定时器和请求。
 * - 自动保存:停手约 1 秒把没发出的操作打成一批(takeBatch),同一时间只有一批在路上;回包(settle)后以库里的最新内容为基线,
 *   把没发出的操作在上面重放。请求失败时(fail)同一批原样留着,下次用同一个批次号重发,服务端认出是同一批。
 * - 别处写入(另一个标签页、小秘书、AI 写提示词落库):拿到比手里新的内容(rebase)就以它为基线重放。
 * - 冲突只在同一个字段两边都改了时出现:列进 conflicts,由创作者选「保留我的」(再发一次,旧值换成现在的值)或「用现在的」(丢掉)。
 * - 撤销重做是逆操作:管这一次打开页面期间在这个页面上做的改动;别处写进来的不进撤销栈。
 *   例外是这个页面发起、由服务端写入的(AI 写提示词):内容照常靠 rebase 拿到,写入的操作用 recordServerStep 放进撤销栈。
 */
import { jsonEqual, type Json } from "./json";
import { applyOp, invertOp, keepMine, opScope, replayOps, type OpOutcome, type OpTarget, type ShotOp } from "./ops";
import type { ShotDoc } from "./doc";

/** 一批里最多带多少个操作(和接口的上限一致) */
export const SESSION_BATCH_MAX = 500;

export interface SessionConflict {
  /** 页面里用来认它的 id */
  id: string;
  /** 页面这边想做的操作 */
  op: ShotOp;
  /** 库里现在的值(缺省 = 现在没有这个字段) */
  current?: Json | null;
}

export interface SessionRejection {
  id: string;
  op: ShotOp;
  rule: string;
  message: string;
}

/** 撤销栈的一步:用户的一次动作(打一段字、加一拍、拖一次顺序),可以是几个操作 */
interface UndoStep {
  ops: ShotOp[];
  /** 连续打字合成一步:同一个键的连续改动并进上一步 */
  key?: string;
}

export interface EditSession {
  /** 服务端已确认的内容和版本号 */
  base: ShotDoc;
  revision: number;
  /** 在路上的一批 */
  inflight?: { batchId: string; ops: ShotOp[] };
  /** 还没发出的操作 */
  pending: ShotOp[];
  /** 画面上看到的内容 */
  view: ShotDoc;
  undo: UndoStep[];
  redo: UndoStep[];
  conflicts: SessionConflict[];
  rejections: SessionRejection[];
  /** 页面内的流水号(冲突、拒绝的 id 用) */
  seq: number;
}

export function openSession(shot: ShotDoc, revision: number): EditSession {
  return { base: shot, revision, pending: [], view: shot, undo: [], redo: [], conflicts: [], rejections: [], seq: 0 };
}

/** 有没有还没被服务端确认的改动(离开页面时提示、生成前先发完) */
export function hasUnsaved(s: EditSession): boolean {
  return s.pending.length > 0 || s.inflight !== undefined;
}

/** 同一个目标、同一个字段的两个 set 能并成一个:旧值取前一个的,新值取后一个的 */
function sameSetScope(a: ShotOp, b: ShotOp): boolean {
  return a.op === "set" && b.op === "set" && a.field === b.field && jsonEqual(a.target, b.target);
}

function mergeSet(first: ShotOp, next: ShotOp): ShotOp {
  if (first.op !== "set" || next.op !== "set") return next;
  const merged: ShotOp = { op: "set", target: first.target, field: first.field };
  if (first.old !== undefined) merged.old = first.old;
  if (next.value !== undefined) merged.value = next.value;
  return merged;
}

/** 把操作接到没发出的队尾;和队尾是同一个字段的 set 就并成一个(打字时不至于每个字一个操作) */
function appendPending(pending: ShotOp[], op: ShotOp): ShotOp[] {
  const last = pending[pending.length - 1];
  // 刚加的一项还没发出就删掉了:两个操作抵消
  if (last && last.op === "insert" && op.op === "delete" && last.item.id === op.id && jsonEqual(last.list, op.list)) return pending.slice(0, -1);
  if (last && sameSetScope(last, op)) {
    const merged = mergeSet(last, op);
    // 改回了原来的值:两个操作抵消
    if (merged.op === "set" && jsonEqual(merged.old, merged.value)) return pending.slice(0, -1);
    return [...pending.slice(0, -1), merged];
  }
  return [...pending, op];
}

/**
 * 页面上的一次改动:在画面内容上执行,能应用的进没发出的队列和撤销栈(清空重做栈)。
 * 在画面上就执行不了的(冲突、被拒绝)不进队列,返回给页面提示;正常操作不会出现,出现说明页面拿的旧值不对。
 * undoKey:连续打字时传同一个键(例如 "beat:b1/description"),连续的改动并成撤销栈里的一步。
 */
export function edit(s: EditSession, ops: readonly ShotOp[], opts: { undoKey?: string; recordUndo?: boolean } = {}): { session: EditSession; refused: Array<{ op: ShotOp; outcome: OpOutcome }> } {
  let view = s.view;
  let pending = s.pending;
  const done: ShotOp[] = [];
  const refused: Array<{ op: ShotOp; outcome: OpOutcome }> = [];
  for (const op of ops) {
    const r = applyOp(view, op);
    if (r.outcome.status !== "applied") { refused.push({ op, outcome: r.outcome }); continue; }
    if (r.shot === view) continue; // 已经是这样了
    view = r.shot;
    pending = appendPending(pending, op);
    done.push(op);
  }
  if (done.length === 0) return { session: s, refused };
  let undo = s.undo;
  if (opts.recordUndo !== false) {
    const last = undo[undo.length - 1];
    if (opts.undoKey && last?.key === opts.undoKey) {
      let merged = last.ops;
      for (const op of done) merged = appendPending(merged, op);
      undo = merged.length > 0 ? [...undo.slice(0, -1), { ops: merged, key: opts.undoKey }] : undo.slice(0, -1);
    } else {
      undo = [...undo, { ops: done, ...(opts.undoKey ? { key: opts.undoKey } : {}) }];
    }
  }
  return { session: { ...s, view, pending, undo, redo: opts.recordUndo === false ? s.redo : [] }, refused };
}

/**
 * 这个页面发起、服务端已经写入的一步(AI 写提示词):内容不在这里改(写入后的内容由 rebase 拿到),
 * 只把操作放进撤销栈,撤销时发它的逆操作;重做栈清空,和页面上的一次改动一样。
 */
export function recordServerStep(s: EditSession, ops: readonly ShotOp[]): EditSession {
  if (ops.length === 0) return s;
  return { ...s, undo: [...s.undo, { ops: [...ops] }], redo: [] };
}

/** 撤销上一步:发出它的逆操作(倒着来)。别处已经又改过的字段撤不动,报给页面 */
export function undo(s: EditSession): { session: EditSession; refused: Array<{ op: ShotOp; outcome: OpOutcome }> } {
  const step = s.undo[s.undo.length - 1];
  if (!step) return { session: s, refused: [] };
  const inverse = [...step.ops].reverse().map(invertOp);
  const r = edit({ ...s, undo: s.undo.slice(0, -1) }, inverse, { recordUndo: false });
  return { session: { ...r.session, redo: [...s.redo, { ops: step.ops }] }, refused: r.refused };
}

/** 重做:把撤销掉的那一步再做一遍 */
export function redo(s: EditSession): { session: EditSession; refused: Array<{ op: ShotOp; outcome: OpOutcome }> } {
  const step = s.redo[s.redo.length - 1];
  if (!step) return { session: s, refused: [] };
  const r = edit({ ...s, redo: s.redo.slice(0, -1) }, step.ops, { recordUndo: false });
  return { session: { ...r.session, undo: [...s.undo, { ops: step.ops }] }, refused: r.refused };
}

/** 停手后取一批发出去:没发出的操作挪到「在路上」;已经有一批在路上时不取(同一时间只有一个请求) */
export function takeBatch(s: EditSession, batchId: string): { session: EditSession; batch?: { batchId: string; ops: ShotOp[] } } {
  if (s.inflight || s.pending.length === 0) return { session: s };
  const ops = s.pending.slice(0, SESSION_BATCH_MAX);
  const batch = { batchId, ops };
  return { session: { ...s, inflight: batch, pending: s.pending.slice(ops.length) }, batch };
}

/** 请求失败(网络、5xx):这一批原样留着,下次用同一个批次号重发 */
export function retryBatch(s: EditSession): { batchId: string; ops: ShotOp[] } | undefined {
  return s.inflight;
}

/**
 * 以更新的服务端内容为基线,把(在路上的 +)没发出的操作在上面重放。
 * 撞到同一个字段的操作从队列里拿出来,列进冲突;被拒绝的列进拒绝。
 */
function rebaseOnto(s: EditSession, base: ShotDoc, revision: number, keepInflight: boolean): EditSession {
  const replay = [...(keepInflight && s.inflight ? s.inflight.ops : []), ...s.pending];
  let view = base;
  let seq = s.seq;
  const pending: ShotOp[] = [];
  const conflicts = [...s.conflicts];
  const rejections = [...s.rejections];
  const inflightCount = keepInflight && s.inflight ? s.inflight.ops.length : 0;
  replay.forEach((op, i) => {
    const r = applyOp(view, op);
    if (r.outcome.status === "applied") {
      view = r.shot;
      if (i >= inflightCount) pending.push(op);
      return;
    }
    // 在路上的那批由回包定结局,这里只是暂时看不到它的效果
    if (i < inflightCount) return;
    seq += 1;
    if (r.outcome.status === "conflict") conflicts.push({ id: `c${seq}`, op, ...("current" in r.outcome ? { current: r.outcome.current } : {}) });
    else rejections.push({ id: `r${seq}`, op, rule: r.outcome.rule, message: r.outcome.message });
  });
  return { ...s, base, revision, view, pending, conflicts: dedupeConflicts(conflicts), rejections, seq };
}

/** 同一个字段只留最新的一条冲突 */
function dedupeConflicts(list: SessionConflict[]): SessionConflict[] {
  const out: SessionConflict[] = [];
  for (const c of list) {
    const scope = opScope(c.op);
    const i = out.findIndex((x) => jsonEqual(opScope(x.op), scope));
    if (i >= 0) out.splice(i, 1);
    out.push(c);
  }
  return out;
}

/** 回包到了:库里的最新内容成为基线;这一批里冲突和被拒绝的列出来,没发出的在新基线上重放 */
export function settle(s: EditSession, result: { batchId: string; revision: number; shot: ShotDoc; outcomes: readonly OpOutcome[] }): EditSession {
  if (!s.inflight || s.inflight.batchId !== result.batchId) return rebase(s, result.shot, result.revision);
  let seq = s.seq;
  const conflicts = [...s.conflicts];
  const rejections = [...s.rejections];
  s.inflight.ops.forEach((op, i) => {
    const o = result.outcomes[i];
    if (!o || o.status === "applied") return;
    seq += 1;
    if (o.status === "conflict") conflicts.push({ id: `c${seq}`, op, ...("current" in o ? { current: o.current } : {}) });
    else rejections.push({ id: `r${seq}`, op, rule: o.rule, message: o.message });
  });
  const cleared: EditSession = { ...s, inflight: undefined, conflicts, rejections, seq };
  // 等回包期间已经从别处拿到了更新的内容(里面已经有这一批):基线不往回退
  if (result.revision < s.revision) return rebaseOnto(cleared, s.base, s.revision, false);
  return rebaseOnto(cleared, result.shot, result.revision, false);
}

/** 别处写进来、拿到了更新的内容:以它为基线重放;不比手里新的不理 */
export function rebase(s: EditSession, shot: ShotDoc, revision: number): EditSession {
  if (revision <= s.revision) return s;
  return rebaseOnto(s, shot, revision, true);
}

/** 冲突选「保留我的」:旧值换成现在的值,当成一次新的改动(进撤销栈) */
export function keepMineFor(s: EditSession, conflictId: string): { session: EditSession; refused: Array<{ op: ShotOp; outcome: OpOutcome }> } {
  const c = s.conflicts.find((x) => x.id === conflictId);
  if (!c) return { session: s, refused: [] };
  const rest = { ...s, conflicts: s.conflicts.filter((x) => x.id !== conflictId) };
  const conflict: Extract<OpOutcome, { status: "conflict" }> = { status: "conflict", ...(c.current !== undefined ? { current: c.current } : {}) };
  return edit(rest, [keepMine(c.op, conflict)]);
}

/** 冲突选「用现在的」,或者看过了被拒绝的提示:丢掉 */
export function dismiss(s: EditSession, id: string): EditSession {
  return { ...s, conflicts: s.conflicts.filter((x) => x.id !== id), rejections: s.rejections.filter((x) => x.id !== id) };
}

/** 页面要知道某个字段有没有冲突(弹层在字段旁边并排显示两个值) */
export function conflictFor(s: EditSession, target: OpTarget, field: string): SessionConflict | undefined {
  return s.conflicts.find((c) => {
    const scope = opScope(c.op);
    return scope.field === field && jsonEqual(scope.target, target);
  });
}

/** 这些操作在当前画面上的效果(预览用,不进会话) */
export function preview(s: EditSession, ops: readonly ShotOp[]): ShotDoc {
  return replayOps(s.view, ops).shot;
}
