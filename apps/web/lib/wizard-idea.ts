/**
 * 在「我的作品」里写下的一句话,带进新建向导(ADR-093)。只放在内存里:站内跳过去就用上,刷新或直接打开向导时没有。
 */
let idea = "";

export const wizardIdea = {
  set: (text: string) => {
    idea = text.trim();
  },
  get: () => idea,
  clear: () => {
    idea = "";
  },
};

/** 灵感至少这么多字才能往下走 */
export const IDEA_MIN = 10;
export const IDEA_MAX = 2000;
