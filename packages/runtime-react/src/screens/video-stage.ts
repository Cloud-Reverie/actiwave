/**
 * 拍视频的 A/B 双缓冲槽（GameScreen 的视频层）。
 *
 * 一个槽对应一个 <video>：活跃槽显示当前拍，另一个槽停在上一拍的末帧。换拍时把这一拍的视频放进非活跃槽，
 * 它载好（canplay）再翻成活跃槽，两槽靠 opacity 交叉淡化，新视频出来之前旧画面一直在，不落黑。
 *
 * 槽按「这一次播放」认，不按视频地址认（P-116）：多个拍可以引用同一条视频（ADR-050），同一条视频再次成为当前拍时
 * （相邻两拍共用、问询回卡后另一个选项又是它、绕回前面的分镜）也要从头播，并照常等它播完再往下走。
 * 每进入一拍（引擎发一条 RENDER_BEAT）是一次新的播放，编号见 playIdOf；槽的元素 key 带着播放编号，
 * 换了播放就是一个新元素，从头加载，不会拿到停在末帧、已经 ended、不再触发 ended 的旧元素。
 */

export interface VideoSlot {
  /** 视频原始地址（预载好的 Blob 由渲染层按地址换上） */
  url: string;
  /** 承载的是哪一次播放（playIdOf） */
  play: number;
}

export interface VideoStage {
  slots: [VideoSlot | null, VideoSlot | null];
  active: 0 | 1;
  /** 想切到但还没载好的槽（载好再翻 active；这期间旧画面继续显示） */
  pending?: 0 | 1;
}

/** 当前拍要播的视频：第几次播放、地址 */
export interface BeatPlay {
  play: number;
  url: string;
}

export const EMPTY_STAGE: VideoStage = { slots: [null, null], active: 0 };

const playIds = new WeakMap<object, number>();
let lastPlayId = 0;

/**
 * 一次播放的编号：引擎每次进入一拍都发一条新的 RENDER_BEAT（回到同一拍、读档重发也是新的一条），
 * 播放器把它原样存进状态，重渲染时还是同一个对象。所以同一条指令总是同一个编号，新指令是新编号。
 */
export function playIdOf(cmd: object): number {
  let id = playIds.get(cmd);
  if (id === undefined) {
    id = ++lastPlayId;
    playIds.set(cmd, id);
  }
  return id;
}

/**
 * 新的一拍要播 beat.url：已经为这次播放安排过（StrictMode 下 effect 跑两遍）就不动；
 * 否则放进非活跃槽、挂 pending，等它载好再翻转。非活跃槽里原来是什么（包括同一条视频）都换成新元素。
 */
export function stageBeat(stage: VideoStage, beat: BeatPlay): VideoStage {
  if (stage.slots[stage.active]?.play === beat.play) return stage;
  if (stage.pending !== undefined && stage.slots[stage.pending]?.play === beat.play) return stage;
  const other = (stage.active === 0 ? 1 : 0) as 0 | 1;
  const slots: VideoStage["slots"] = [...stage.slots];
  slots[other] = { url: beat.url, play: beat.play };
  return { slots, active: stage.active, pending: other };
}

/** 槽 i 里承载 play 的元素可以播了：它正是待翻转的槽才翻（槽已被后一次播放占用时，迟到的就绪事件不算） */
export function stageReady(stage: VideoStage, i: 0 | 1, play: number): VideoStage {
  if (stage.pending !== i || stage.slots[i]?.play !== play) return stage;
  return { slots: stage.slots, active: i, pending: undefined };
}

/** 槽里元素的 key：同一个槽换了播放就换一个新元素 */
export function slotKey(i: 0 | 1, slot: VideoSlot): string {
  return `${i}:${slot.play}`;
}

/** 槽 i 是不是正显示着当前拍的这次播放：开播（kick）、播完放行（ended）、快进快退都只认它 */
export function servesPlay(stage: VideoStage, i: 0 | 1, beat: BeatPlay | null): boolean {
  return !!beat && i === stage.active && stage.slots[i]?.play === beat.play;
}

/**
 * 槽 i 是不是承载着当前拍的这次播放，不管已经显示（活跃槽）还是还在加载（待翻转的槽）。
 * 加载或解码失败（error）按它放行（P-117）：新元素在翻转之前就失败时它还不是活跃槽，只认活跃槽这一拍就停住了。
 */
export function holdsPlay(stage: VideoStage, i: 0 | 1, beat: BeatPlay | null): boolean {
  return !!beat && stage.slots[i]?.play === beat.play;
}

/** 当前拍的这次播放还没显示出来：新元素还没安排进槽，或在待翻转的槽里还没载好。久等不来时放行点击（P-117） */
export function awaitsPlay(stage: VideoStage, beat: BeatPlay | null): boolean {
  return !!beat && !servesPlay(stage, stage.active, beat);
}
