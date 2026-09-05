/**
 * 样例作品《雾都疑云》——线上调试用(ADR-015 结构,DSL v1)。
 * 结构完整但体量最小:1 场景卡 + 2 角色卡、3 分镜、守卫分叉(hp/线索)驱动 3 结局,
 * 覆盖全部拍类型(bg/sprite/line/narration/choice/shot/bgm/sfx/wait)。
 * 内容属创作演示,可直接被 runtime 消费(变量改变结局的最小验收件)。
 */
import { Project, SCHEMA_VERSION, validateProject } from "@actiwave/dsl";

export const DEMO_PROJECT = Project.parse({
  schemaVersion: SCHEMA_VERSION,
  meta: {
    title: "雾都疑云",
    author: "凌波演示",
    synopsis: "民国上海,一桩委托把侦探卷入雾夜疑案。血量与线索决定三种结局。",
    tags: ["悬疑", "民国", "demo"],
  },
  premise:
    "1923 年的上海,租界林立,雾夜频发。传闻雾中有「白衣人」出没,与三个月内三起失踪案有关。你是私家侦探沈砚,受报社记者顾晚秋之托调查真相。基调:悬疑、克制、带一点旧时代的哀愁。禁忌:不出现超自然实体,一切怪谈最终都有人为解释。",
  style: { prompt: "民国上海,水彩手绘风,暖黄灯光与青灰雾色对比,电影感构图" },
  variables: [
    { key: "hp", type: "number", initial: 100, min: 0, max: 100, description: "侦探的血量" },
    { key: "clues", type: "number", initial: 0, min: 0, max: 3, description: "已掌握线索数" },
    { key: "trustWan", type: "boolean", initial: false, description: "是否信任顾晚秋" },
  ],
  codex: [
    {
      id: "shen_yan",
      type: "character",
      name: "沈砚",
      profile: "32 岁私家侦探,前法租界巡捕。话少,观察敏锐,不信任任何人但外冷内热。口头禅:「案子不说谎,人才会。」",
      visual: {
        prompt: "民国男侦探,长风衣,礼帽,清瘦面容,眼神锐利",
        slots: [
          { slot: "front", asset: { assetId: "ast_shen_front" }, prompt: "正面全身,礼帽压低" },
          { slot: "side", asset: { assetId: "ast_shen_side" }, prompt: "侧面半身,回望" },
          { slot: "expression_thinking", asset: { assetId: "ast_shen_think" }, prompt: "特写,蹙眉沉思" },
        ],
      },
      audio: { voice: "低沉沙哑,语速慢" },
    },
    {
      id: "gu_wanqiu",
      type: "character",
      name: "顾晚秋",
      profile: "26 岁报社记者,大胆果决,为真相可以冒险。表面委托人,真实身份与失踪案有关联。说话直接,偶尔试探沈砚。",
      visual: {
        prompt: "民国女记者,短发,呢子大衣,胸前挂相机",
        slots: [
          { slot: "front", asset: { assetId: "ast_gu_front" }, prompt: "正面全身,抱采访本" },
          { slot: "expression_smile", asset: { assetId: "ast_gu_smile" }, prompt: "特写,意味不明的微笑" },
        ],
      },
      audio: { voice: "清亮,语速快" },
    },
    {
      id: "fog_alley",
      type: "scene",
      name: "雾巷",
      profile: "法租界边缘的窄巷,青石板路,两侧石库门,路灯昏黄。夜里雾气弥漫,能见度不足十步。第三起失踪案的第一现场。",
      visual: {
        prompt: "民国上海窄巷夜景,青石板,昏黄路灯,浓雾",
        slots: [
          { slot: "night", asset: { assetId: "ast_alley_night" }, prompt: "夜,浓雾" },
          { slot: "dawn", asset: { assetId: "ast_alley_dawn" }, prompt: "黎明,雾散" },
        ],
      },
      audio: { ambience: "远处黄包车铃声,风声,滴水" },
    },
  ],
  graph: {
    nodes: [
      { id: "n_start", kind: "start" },
      { id: "n_s1", kind: "shot", shot: "s1_night_alley" },
      { id: "n_s2", kind: "shot", shot: "s2_the_choice" },
      { id: "n_s3", kind: "shot", shot: "s3_confront" },
      { id: "n_true", kind: "ending", label: "真相大白" },
      { id: "n_half", kind: "ending", label: "雾里看花" },
      { id: "n_worst", kind: "ending", label: "葬身雾夜" },
    ],
    edges: [
      { from: "n_start", to: "n_s1" },
      { from: "n_s1", to: "n_s2" },
      { from: "n_s2", to: "n_s3", guard: { var: "hp", op: "gte", value: 40 }, label: "血量尚存" },
      { from: "n_s2", to: "n_worst", guard: { var: "hp", op: "lt", value: 40 }, label: "重伤" },
      { from: "n_s3", to: "n_true", guard: { all: [{ var: "clues", op: "gte", value: 2 }, { var: "trustWan", op: "eq", value: true }] }, label: "线索充分且互信" },
      { from: "n_s3", to: "n_half", guard: { var: "clues", op: "gte", value: 1 }, label: "线索不足" },
      { from: "n_s3", to: "n_worst", label: "兜底" },
    ],
  },
  shots: [
    {
      id: "s1_night_alley",
      title: "雾夜现场",
      intent: "建立氛围,玩家做出第一个影响信任的选择。",
      scene: "fog_alley",
      characters: ["shen_yan", "gu_wanqiu"],
      beats: [
        { kind: "bgm", prompt: "老上海爵士,慢板,雾夜质感" },
        { kind: "bg", scene: "fog_alley", variant: "night" },
        { kind: "narration", text: "民国十二年,冬。上海连起了三场大雾,雾里丢了三个人。" },
        { kind: "sprite", character: "gu_wanqiu" },
        { kind: "line", character: "gu_wanqiu", text: "沈先生,就是这里。第三个人,就是在这条巷子里没的。", emotion: "急切" },
        { kind: "sprite", character: "shen_yan" },
        { kind: "line", character: "shen_yan", text: "案子不说谎,人才会。顾小姐,你还没告诉我,你为什么盯上这件案子。", emotion: "冷淡" },
        {
          kind: "choice",
          prompt: "如何回应顾晚秋?",
          options: [
            { text: "把烟递过去:「慢慢说,我听着。」", effects: [{ key: "trustWan", op: "set", value: true }, { key: "clues", op: "add", value: 1 }] },
            { text: "背过身:「查案前,先把你自己摘干净。」", effects: [{ key: "trustWan", op: "set", value: false }] },
          ],
        },
        { kind: "sfx", prompt: "远处金属拖地声,由远及近" },
        { kind: "shot", prompt: "巷口雾中一个白衣轮廓缓缓逼近,镜头拉近,沈砚按住帽檐", durationMs: 5000, scene: "fog_alley", characters: ["shen_yan", "gu_wanqiu"] },
        { kind: "wait", durationMs: 800 },
      ],
      effects: [],
    },
    {
      id: "s2_the_choice",
      title: "雾中追凶",
      intent: "遭遇战:玩家用血量换线索,数值决定生死走向。",
      scene: "fog_alley",
      characters: ["shen_yan"],
      beats: [
        { kind: "narration", text: "白衣人在雾里穿行,像一条不肯沉底的鱼。" },
        { kind: "line", character: "shen_yan", text: "想让我跟,就别留活口给雾。", emotion: "低声" },
        {
          kind: "choice",
          prompt: "追,还是绕?",
          options: [
            { text: "正面追入浓雾(危险)", effects: [{ key: "hp", op: "add", value: -50 }, { key: "clues", op: "add", value: 2 }] },
            { text: "绕巷包抄(稳妥)", effects: [{ key: "hp", op: "add", value: -10 }, { key: "clues", op: "add", value: 1 }] },
          ],
        },
        { kind: "shot", prompt: "追逐戏:雾巷中追逐的白衣背影,脚步溅起水花,镜头晃动", durationMs: 6000, scene: "fog_alley", characters: ["shen_yan"] },
        { kind: "sfx", prompt: "急促脚步,心跳声" },
      ],
      effects: [],
    },
    {
      id: "s3_confront",
      title: "对峙",
      intent: "回收伏笔:线索与信任决定能否揭开真相。",
      scene: "fog_alley",
      characters: ["shen_yan", "gu_wanqiu"],
      beats: [
        { kind: "bg", scene: "fog_alley", variant: "dawn" },
        { kind: "narration", text: "雾要散了。巷子尽头,顾晚秋站在晨光与雾的交界线上。" },
        { kind: "line", character: "gu_wanqiu", text: "沈先生,现在你可以问了。最后一次机会。", emotion: "平静" },
        { kind: "shot", prompt: "黎明的雾巷,两人对峙,逆光剪影", durationMs: 4500, scene: "fog_alley", characters: ["shen_yan", "gu_wanqiu"] },
      ],
      effects: [],
    },
  ],
});

// 构造期自检:样例必须永远合法(不合法会在 seed 时崩,CI/部署立刻暴露)
const issues = validateProject(DEMO_PROJECT);
if (issues.length > 0) {
  throw new Error(`demo project invalid: ${JSON.stringify(issues)}`);
}
