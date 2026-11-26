/** 音色(ADR-058):内容模型里的音色 id 带供应商前缀,如 minimax:female-shaonv */

/** 内容模型里的音色 id → { 供应商, voice_id };不带已知前缀的旧描述文字视为未设置 */
export function parseVoiceRef(raw: string | undefined | null): { provider: "minimax"; voiceId: string } | null {
  const m = /^minimax:(.+)$/.exec(raw?.trim() ?? "");
  return m ? { provider: "minimax", voiceId: m[1]! } : null;
}

/** 创作端可选的系统音色(MiniMax 普通话,官方系统音色表节选);label 为界面显示名 */
export const MINIMAX_VOICES: ReadonlyArray<{ id: string; label: string; group: "男声" | "女声" | "童声" | "旁白" }> = [
  { id: "male-qn-qingse", label: "青涩青年", group: "男声" },
  { id: "male-qn-jingying", label: "精英青年", group: "男声" },
  { id: "male-qn-badao", label: "霸道青年", group: "男声" },
  { id: "male-qn-daxuesheng", label: "青年大学生", group: "男声" },
  { id: "junlang_nanyou", label: "俊朗男友", group: "男声" },
  { id: "lengdan_xiongzhang", label: "冷淡学长", group: "男声" },
  { id: "Chinese (Mandarin)_Gentleman", label: "温润男声", group: "男声" },
  { id: "Chinese (Mandarin)_Unrestrained_Young_Man", label: "不羁青年", group: "男声" },
  { id: "Chinese (Mandarin)_Southern_Young_Man", label: "南方小哥", group: "男声" },
  { id: "Chinese (Mandarin)_Reliable_Executive", label: "沉稳高管", group: "男声" },
  { id: "Chinese (Mandarin)_Humorous_Elder", label: "搞笑大爷", group: "男声" },
  { id: "female-shaonv", label: "少女", group: "女声" },
  { id: "female-yujie", label: "御姐", group: "女声" },
  { id: "female-chengshu", label: "成熟女性", group: "女声" },
  { id: "female-tianmei", label: "甜美女性", group: "女声" },
  { id: "danya_xuejie", label: "淡雅学姐", group: "女声" },
  { id: "Chinese (Mandarin)_Warm_Girl", label: "温暖少女", group: "女声" },
  { id: "Chinese (Mandarin)_Wise_Women", label: "阅历姐姐", group: "女声" },
  { id: "Chinese (Mandarin)_Kind-hearted_Antie", label: "热心大婶", group: "女声" },
  { id: "Chinese (Mandarin)_Kind-hearted_Elder", label: "花甲奶奶", group: "女声" },
  { id: "clever_boy", label: "聪明男童", group: "童声" },
  { id: "lovely_girl", label: "萌萌女童", group: "童声" },
  { id: "Chinese (Mandarin)_Male_Announcer", label: "播报男声", group: "旁白" },
  { id: "Chinese (Mandarin)_News_Anchor", label: "新闻女声", group: "旁白" },
  { id: "Chinese (Mandarin)_Radio_Host", label: "电台男主播", group: "旁白" },
  { id: "Chinese (Mandarin)_Lyrical_Voice", label: "抒情男声", group: "旁白" },
];
