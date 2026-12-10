/** 音色(ADR-058):内容模型里的音色 id 带供应商前缀,如 minimax:female-shaonv */

/** 内容模型里的音色 id → { 供应商, voice_id };不带已知前缀的旧描述文字视为未设置 */
export function parseVoiceRef(raw: string | undefined | null): { provider: "minimax"; voiceId: string } | null {
  const m = /^minimax:(.+)$/.exec(raw?.trim() ?? "");
  return m ? { provider: "minimax", voiceId: m[1]! } : null;
}

export interface VoiceOption {
  id: string;
  /** 界面显示名(创作端是中文) */
  label: string;
  group: "男声" | "女声" | "童声" | "旁白";
  /** 这个音色念哪种语言(ADR-074 第 4 期:每种语言有自己的音色表,中文音色念英文效果差) */
  lang: string;
  /** 供应商给的英文名(英文音色才有,方便对照官方试听页) */
  name?: string;
}

/** 普通话系统音色(MiniMax 官方系统音色表节选) */
const MANDARIN_VOICES: ReadonlyArray<Omit<VoiceOption, "lang">> = [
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

/** 英文系统音色(MiniMax 官方系统音色表节选,2026-12 核对 platform.minimax.io 系统音色 id 表) */
const ENGLISH_VOICES: ReadonlyArray<Omit<VoiceOption, "lang">> = [
  { id: "English_Trustworth_Man", label: "可靠男声", name: "Trustworthy Man", group: "男声" },
  { id: "English_Gentle-voiced_man", label: "温和男声", name: "Gentle-voiced Man", group: "男声" },
  { id: "English_ReservedYoungMan", label: "内敛青年", name: "Reserved Young Man", group: "男声" },
  { id: "English_DecentYoungMan", label: "得体青年", name: "Decent Young Man", group: "男声" },
  { id: "English_Diligent_Man", label: "勤恳男士", name: "Diligent Man", group: "男声" },
  { id: "English_magnetic_voiced_man", label: "磁性男声", name: "Magnetic-voiced Male", group: "男声" },
  { id: "English_ManWithDeepVoice", label: "低沉男声", name: "Man With Deep Voice", group: "男声" },
  { id: "English_Deep-VoicedGentleman", label: "低沉绅士", name: "Deep-voiced Gentleman", group: "男声" },
  { id: "English_WiseScholar", label: "睿智学者", name: "Wise Scholar", group: "男声" },
  { id: "English_PassionateWarrior", label: "热血战士", name: "Passionate Warrior", group: "男声" },
  { id: "English_PatientMan", label: "耐心男士", name: "Patient Man", group: "男声" },
  { id: "English_Jovialman", label: "快活大叔", name: "Jovial Man", group: "男声" },
  { id: "English_FriendlyPerson", label: "友善小哥", name: "Friendly Guy", group: "男声" },
  { id: "English_Aussie_Bloke", label: "澳洲小伙", name: "Aussie Bloke", group: "男声" },
  { id: "English_Graceful_Lady", label: "优雅女士", name: "Graceful Lady", group: "女声" },
  { id: "English_CalmWoman", label: "沉静女声", name: "Calm Woman", group: "女声" },
  { id: "English_SereneWoman", label: "恬静女声", name: "Serene Woman", group: "女声" },
  { id: "English_ConfidentWoman", label: "自信女声", name: "Confident Woman", group: "女声" },
  { id: "English_Wiselady", label: "睿智女士", name: "Wise Lady", group: "女声" },
  { id: "English_SentimentalLady", label: "多情女士", name: "Sentimental Lady", group: "女声" },
  { id: "English_ImposingManner", label: "威严女王", name: "Imposing Queen", group: "女声" },
  { id: "English_MatureBoss", label: "强势女上司", name: "Bossy Lady", group: "女声" },
  { id: "English_Upbeat_Woman", label: "开朗女声", name: "Upbeat Woman", group: "女声" },
  { id: "English_radiant_girl", label: "明媚少女", name: "Radiant Girl", group: "女声" },
  { id: "English_PlayfulGirl", label: "俏皮少女", name: "Playful Girl", group: "女声" },
  { id: "English_Soft-spokenGirl", label: "轻声少女", name: "Soft-Spoken Girl", group: "女声" },
  { id: "English_Kind-heartedGirl", label: "善良少女", name: "Kind-Hearted Girl", group: "女声" },
  { id: "English_WhimsicalGirl", label: "古灵精怪", name: "Whimsical Girl", group: "女声" },
  { id: "English_SadTeen", label: "少年", name: "Teen Boy", group: "童声" },
  { id: "English_Strong-WilledBoy", label: "倔强男孩", name: "Strong-Willed Boy", group: "童声" },
  { id: "English_LovelyGirl", label: "可爱女孩", name: "Lovely Girl", group: "童声" },
  { id: "English_expressive_narrator", label: "表现力旁白", name: "Expressive Narrator", group: "旁白" },
  { id: "English_CaptivatingStoryteller", label: "说书人", name: "Captivating Storyteller", group: "旁白" },
  { id: "English_AnimeCharacter", label: "女声旁白", name: "Female Narrator", group: "旁白" },
];

/** 创作端可选的系统音色,按语言分组(界面显示 label;英文音色另带官方英文名) */
export const MINIMAX_VOICES: ReadonlyArray<VoiceOption> = [
  ...MANDARIN_VOICES.map((v) => ({ ...v, lang: "zh" })),
  ...ENGLISH_VOICES.map((v) => ({ ...v, lang: "en" })),
];

/** 语言代码只看主语言(en-US → en,zh-Hant → zh) */
const baseLang = (lang: string) => lang.split("-")[0]!.toLowerCase();

/** 这种语言能选的音色;音色表里没有这种语言时给全部(MiniMax 系统音色多数能念多种语言,只是口音不地道) */
export function voicesForLang(lang: string): ReadonlyArray<VoiceOption> {
  const own = MINIMAX_VOICES.filter((v) => v.lang === baseLang(lang));
  return own.length ? own : MINIMAX_VOICES;
}

/** 音色 id 念的是哪种语言;认不出(自定义音色、旧数据)返回 null */
export function voiceLangOf(raw: string | undefined | null): string | null {
  const ref = parseVoiceRef(raw);
  if (!ref) return null;
  const hit = MINIMAX_VOICES.find((v) => v.id === ref.voiceId);
  if (hit) return hit.lang;
  if (ref.voiceId.startsWith("English_")) return "en";
  if (ref.voiceId.startsWith("Chinese (Mandarin)_")) return "zh";
  return null;
}

/** 音色试听念的一句话,按音色的语言挑 */
export const VOICE_PREVIEW_TEXTS: Readonly<Record<string, string>> = {
  zh: "你好,这是我的声音。接下来的故事,由我来讲给你听。",
  en: "Hello, this is my voice. Let me tell you the story that comes next.",
};
export function voicePreviewText(raw: string | undefined | null): string {
  return VOICE_PREVIEW_TEXTS[voiceLangOf(raw) ?? "zh"] ?? VOICE_PREVIEW_TEXTS.zh!;
}
