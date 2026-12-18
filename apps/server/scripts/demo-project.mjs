/**
 * 样例作品《雾都疑云》——线上调试用(ADR-015 结构,DSL v1;ADR-028 双剧情流)。
 * 多视角全特性验收件:选角卡(开局选角)+ 双剧情线(沈砚线/顾晚秋线)+
 * 镜象共享镜(s0 序幕/end_lost,POV 无关)+ 兄弟镜(对峙/结局各线自有)+
 * 实体变量(gu_wanqiu.trust / shen_yan.trust:同一对人物的信任,分属两个实体)+
 * 选择卡(锚定拍,效果+goto)+ 守卫分叉(clues/实体信任 → 三结局)。
 * 拍平分镜表(ADR-018):每拍一行,资产引用走 @(实体名),bgm 分镜级。
 */
import { Project, SCHEMA_VERSION, validateProject } from "@actiwave/dsl";

export const DEMO_PROJECT = Project.parse({
  schemaVersion: SCHEMA_VERSION,
  meta: {
    title: "雾都疑云",
    author: "凌波演示",
    synopsis: "民国上海,一桩委托把侦探与记者先后卷入雾夜疑案。选择你的视角——线索与信任决定三种结局。",
    tags: ["悬疑", "民国", "demo"],
  },
  premise:
    "1923 年的上海,租界林立,雾夜频发。传闻雾中有「白衣人」出没,与三个月内三起失踪案有关。你可以是私家侦探沈砚,也可以是报社记者顾晚秋——两条视角,同一夜雾。基调:悬疑、克制、带一点旧时代的哀愁。禁忌:不出现超自然实体,一切怪谈最终都有人为解释。",
  style: { prompt: "民国上海,水彩手绘风,暖黄灯光与青灰雾色对比,电影感构图" },
  variables: [
    { key: "hp", type: "number", initial: 100, min: 0, max: 100, description: "玩家的血量(全局)" },
    { key: "clues", type: "number", initial: 0, min: 0, max: 3, description: "已掌握线索数(全局)" },
    { key: "trust", entity: "gu_wanqiu", type: "number", initial: 0, min: 0, max: 5, description: "顾晚秋对沈砚的信任(沈砚线驱动)" },
    { key: "trust", entity: "shen_yan", type: "number", initial: 0, min: 0, max: 5, description: "沈砚对顾晚秋的信任(顾晚秋线驱动)" },
  ],
  selection: {
    prompt: "选择你在《雾都疑云》中的视角",
    candidates: [
      {
        character: "shen_yan",
        intro: "以侦探沈砚的视角调查——案子不说谎,人才会。",
        storyline: "line_shen",
      },
      {
        character: "gu_wanqiu",
        intro: "以记者顾晚秋的视角追真相——有些秘密,她自己也还没解开。",
        storyline: "line_gu",
      },
    ],
  },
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
  storylines: [
    {
      id: "line_shen",
      title: "沈砚线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_s0", kind: "shot", shot: "s0_prologue" },
          { id: "n_s1", kind: "shot", shot: "s1_shen" },
          { id: "n_s2", kind: "shot", shot: "s2_chase" },
          { id: "n_s3", kind: "shot", shot: "s3_shen" },
          { id: "n_true", kind: "ending", shot: "end_truth" },
          { id: "n_half", kind: "ending", shot: "end_haze" },
          { id: "n_worst", kind: "ending", shot: "end_lost" },
        ],
        edges: [
          { from: "n_start", to: "n_s0" },
          { from: "n_s0", to: "n_s1" },
          { from: "n_s1", to: "n_s2" },
          { from: "n_s2", to: "n_s3", guard: { var: "hp", op: "gte", value: 40 }, label: "血量尚存" },
          { from: "n_s2", to: "n_worst", guard: { var: "hp", op: "lt", value: 40 }, label: "重伤" },
          {
            from: "n_s3", to: "n_true",
            guard: { all: [{ var: "clues", op: "gte", value: 2 }, { var: "trust", entity: "gu_wanqiu", op: "gte", value: 2 }] },
            label: "线索充分且互信",
          },
          { from: "n_s3", to: "n_half", guard: { var: "clues", op: "gte", value: 1 }, label: "线索不足" },
          { from: "n_s3", to: "n_worst", label: "兜底" },
        ],
      },
    },
    {
      id: "line_gu",
      title: "顾晚秋线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_s0", kind: "shot", shot: "s0_prologue" },
          { id: "n_g1", kind: "shot", shot: "s1_gu" },
          { id: "n_g2", kind: "shot", shot: "s2_gu" },
          { id: "n_g3", kind: "shot", shot: "s3_gu" },
          { id: "n_true_g", kind: "ending", shot: "end_truth_g" },
          { id: "n_half_g", kind: "ending", shot: "end_haze_g" },
          { id: "n_worst", kind: "ending", shot: "end_lost" },
        ],
        edges: [
          { from: "n_start", to: "n_s0" },
          { from: "n_s0", to: "n_g1" },
          { from: "n_g1", to: "n_g2" },
          { from: "n_g2", to: "n_g3", guard: { var: "hp", op: "gte", value: 40 }, label: "血量尚存" },
          { from: "n_g2", to: "n_worst", guard: { var: "hp", op: "lt", value: 40 }, label: "重伤" },
          {
            from: "n_g3", to: "n_true_g",
            guard: { all: [{ var: "clues", op: "gte", value: 2 }, { var: "trust", entity: "shen_yan", op: "gte", value: 2 }] },
            label: "线索充分且互信",
          },
          { from: "n_g3", to: "n_half_g", guard: { var: "clues", op: "gte", value: 1 }, label: "线索不足" },
          { from: "n_g3", to: "n_worst", label: "兜底" },
        ],
      },
    },
  ],
  shots: [
    {
      // 镜象:两线共享同一份数据(POV 无关的序幕,无 effects/choices)
      id: "s0_prologue",
      title: "雾都·序幕",
      intent: "建立氛围:雾、巷、失踪案(与视角无关)。",
      beats: [
        {
          id: "b_s0_1",
          durationMs: 5000,
          description: "@雾巷 夜,雾气贴着青石板滚动,远处路灯忽明忽暗",
          shotSize: "全景",
          cameraMove: "固定",
          lighting: "暖黄路灯光穿透青灰雾色",
          dialogue: [{ id: "l_demo_1", speaker: "旁白", text: "民国十二年,冬。上海连起了三场大雾,雾里丢了三个人。" }],
          sfx: "远处金属拖地声,由远及近",
        },
      ],
      effects: [],
      bgm: { prompt: "老上海爵士,慢板,雾夜质感" },
    },
    {
      id: "s1_shen",
      title: "雾夜现场·沈砚",
      intent: "沈砚视角开场:接受委托,建立与顾晚秋的信任。",
      beats: [
        {
          id: "b_s1s_1",
          durationMs: 5000,
          description: "@雾巷 巷口,@沈砚 与 @顾晚秋 立在雾里,第三起失踪案的第一现场",
          shotSize: "全景",
          cameraMove: "推",
          lighting: "人物逆光剪影,雾中泛蓝",
          dialogue: [
            { id: "l_demo_2", speaker: "顾晚秋", text: "沈先生,就是这里。第三个人,就是在这条巷子里没的。" },
            { id: "l_demo_3", speaker: "沈砚", text: "案子不说谎,人才会。顾小姐,你还没告诉我,你为什么盯上这件案子。" },
          ],
          sfx: "",
        },
        {
          id: "b_s1s_2",
          durationMs: 4000,
          description: "巷口雾中一个白衣轮廓缓缓逼近,沈砚按住帽檐,把顾晚秋挡在身后",
          shotSize: "中景",
          cameraMove: "推",
          lighting: "白衣轮廓过曝",
          dialogue: [],
          sfx: "",
        },
      ],
      choices: [
        {
          id: "ch_s1s",
          anchorBeat: "b_s1s_2",
          narration: "顾晚秋递来采访本,里面夹着她私下调查的三个月记录。",
          options: [
            { id: "opt_s1s_open", label: "交底:把你的调查全部告诉我", effects: [{ key: "trust", entity: "gu_wanqiu", op: "add", value: 2 }, { key: "clues", op: "add", value: 1 }] },
            { id: "opt_s1s_hold", label: "保留:各查各的,别互相拖累", effects: [] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s1_gu",
      title: "雾夜现场·顾晚秋",
      intent: "顾晚秋视角开场:她的秘密——她认得第三个失踪的人。",
      beats: [
        {
          id: "b_s1g_1",
          durationMs: 5000,
          description: "@雾巷 巷口,@顾晚秋 独自立在雾里,直到 @沈砚 的脚步声停在身后",
          shotSize: "全景",
          cameraMove: "拉",
          lighting: "人物逆光剪影,雾中泛蓝",
          dialogue: [
            { id: "l_demo_4", speaker: "旁白", text: "顾晚秋比约定时间早到了半小时。她在等一个人,也在等自己下定决心。" },
            { id: "l_demo_5", speaker: "沈砚", text: "顾小姐,你的稿子里写漏了一样东西——第三个失踪的人,你认识。" },
          ],
          sfx: "",
        },
        {
          id: "b_s1g_2",
          durationMs: 4000,
          description: "顾晚秋握紧相机背带,巷口雾中一个白衣轮廓缓缓逼近",
          shotSize: "中景",
          cameraMove: "推",
          lighting: "白衣轮廓过曝",
          dialogue: [],
          sfx: "",
        },
      ],
      choices: [
        {
          id: "ch_s1g",
          anchorBeat: "b_s1g_2",
          narration: "沈砚的目光落在她的采访本上——里面夹着她私下调查的三个月记录。",
          options: [
            { id: "opt_s1g_true", label: "坦白:他是我哥哥,我不能不管", effects: [{ key: "trust", entity: "shen_yan", op: "add", value: 2 }, { key: "clues", op: "add", value: 1 }] },
            { id: "opt_s1g_hide", label: "隐瞒:只是职业敏感而已", effects: [] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s2_chase",
      title: "雾中追凶·沈砚",
      intent: "遭遇战:用血量换线索,数值决定生死走向。",
      beats: [
        {
          id: "b_s2c_1",
          durationMs: 6000,
          description: "@雾巷 追逐戏:雾巷中追逐的白衣背影,脚步溅起水花,@沈砚 紧追不舍",
          shotSize: "远景",
          cameraMove: "手持",
          lighting: "频闪的路灯,雾团忽散忽聚",
          dialogue: [{ id: "l_demo_6", speaker: "沈砚", text: "想让我跟,就别留活口给雾。" }],
          sfx: "急促脚步,心跳声",
        },
      ],
      choices: [
        {
          id: "ch_s2c",
          anchorBeat: "b_s2c_1",
          narration: "白衣人在死巷尽头停下了——是扑上去,还是先保命?",
          options: [
            { id: "opt_s2c_risk", label: "冒死取证:扑上去按住他", effects: [{ key: "hp", op: "add", value: -20 }, { key: "clues", op: "add", value: 1 }] },
            { id: "opt_s2c_safe", label: "保命撤离:记下逃跑路线", effects: [{ key: "hp", op: "add", value: -5 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s2_gu",
      title: "暗房抉择·顾晚秋",
      intent: "顾晚秋的战场在报社暗房:这组照片发,还是不发。",
      beats: [
        {
          id: "b_s2g_1",
          durationMs: 6000,
          description: "@顾晚秋 在报社暗房,红灯下显影液里浮出白衣人的正面——她认得这张脸",
          shotSize: "近景",
          cameraMove: "固定",
          lighting: "暗房红灯,相纸反光",
          dialogue: [{ id: "l_demo_7", speaker: "顾晚秋", text: "(显影液里,那张脸一点点清楚起来——不行,得有人知道。)" }],
          sfx: "暗房挂钟,水滴",
        },
      ],
      choices: [
        {
          id: "ch_s2g",
          anchorBeat: "b_s2g_1",
          narration: "头版头条就在手里——但发出去,打草惊蛇;扣下,真相可能永远出不来。",
          options: [
            { id: "opt_s2g_pub", label: "公开报道:头版见报,逼他现身", effects: [{ key: "clues", op: "add", value: 1 }, { key: "hp", op: "add", value: -20 }] },
            { id: "opt_s2g_hold", label: "扣下稿件:私下再查一层", effects: [{ key: "hp", op: "add", value: -5 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s3_shen",
      title: "对峙·沈砚",
      intent: "回收伏笔:线索与信任决定能否揭开真相。",
      beats: [
        {
          id: "b_s3s_1",
          durationMs: 4500,
          description: "@雾巷 黎明,雾要散了。巷子尽头,@顾晚秋 站在晨光与雾的交界线上,@沈砚 走近",
          shotSize: "中远景",
          cameraMove: "移",
          lighting: "晨光逆光,雾金渐散",
          dialogue: [
            { id: "l_demo_8", speaker: "顾晚秋", text: "沈先生,现在你可以问了。最后一次机会。" },
          ],
          sfx: "",
        },
      ],
      effects: [],
    },
    {
      id: "s3_gu",
      title: "对峙·顾晚秋",
      intent: "顾晚秋的对峙:她约沈砚来,是把最后一块拼图交出去。",
      beats: [
        {
          id: "b_s3g_1",
          durationMs: 4500,
          description: "@雾巷 黎明,雾要散了。巷子尽头,@沈砚 站在晨光与雾的交界线上,@顾晚秋 走近",
          shotSize: "中远景",
          cameraMove: "移",
          lighting: "晨光逆光,雾金渐散",
          dialogue: [
            { id: "l_demo_9", speaker: "顾晚秋", text: "沈先生,最后一次。我把我哥的事,全部告诉你。" },
          ],
          sfx: "",
        },
      ],
      effects: [],
    },
    {
      id: "end_truth",
      title: "真相大白",
      intent: "沈砚线好结局:真相随雾散而落地。",
      beats: [
        {
          id: "b_et_1",
          durationMs: 6000,
          description: "@雾巷 黎明,雾散。@沈砚 把证据摊在晨光里,@顾晚秋 按下快门",
          shotSize: "全景",
          cameraMove: "拉",
          lighting: "晨光铺满青石板,雾气尽褪",
          dialogue: [
            { id: "l_demo_10", speaker: "沈砚", text: "案子不说谎。现在,人也不说了。" },
            { id: "l_demo_11", speaker: "旁白", text: "雾散了,失踪案告破,报纸头版只印了四个字:真相大白。" },
          ],
          sfx: "相机快门,清晨鸟鸣",
        },
      ],
      effects: [],
    },
    {
      id: "end_haze",
      title: "雾里看花",
      intent: "沈砚线普通结局:拿到真相的一半,另一半留在雾里。",
      beats: [
        {
          id: "b_eh_1",
          durationMs: 5000,
          description: "@雾巷 雾半散,@顾晚秋 收起采访本转身离去,@沈砚 立在原地",
          shotSize: "中景",
          cameraMove: "固定",
          lighting: "灰白晨雾,光斑斑驳",
          dialogue: [
            { id: "l_demo_12", speaker: "顾晚秋", text: "沈先生,有些案子,知道一半比知道全部更安全。" },
            { id: "l_demo_13", speaker: "旁白", text: "线索断在雾里。这案子破了,又好像没破。" },
          ],
          sfx: "远去的高跟鞋声",
        },
      ],
      effects: [],
    },
    {
      id: "end_truth_g",
      title: "头版真相",
      intent: "顾晚秋线好结局:她把哥哥的名字从失踪名单上移进了头版。",
      beats: [
        {
          id: "b_etg_1",
          durationMs: 6000,
          description: "@雾巷 黎明,雾散。@顾晚秋 把最后一页稿件递给 @沈砚,按下快门",
          shotSize: "全景",
          cameraMove: "拉",
          lighting: "晨光铺满青石板,雾气尽褪",
          dialogue: [
            { id: "l_demo_14", speaker: "顾晚秋", text: "沈先生,这回换我说:真相大白。" },
            { id: "l_demo_15", speaker: "旁白", text: "头版刊出那日,雾都的失踪名单划掉了三行,添上了一个记者的名字。" },
          ],
          sfx: "印刷机轰鸣渐起,清晨鸟鸣",
        },
      ],
      effects: [],
    },
    {
      id: "end_haze_g",
      title: "未刊之稿",
      intent: "顾晚秋线普通结局:稿子扣下了,真相留了一半在抽屉里。",
      beats: [
        {
          id: "b_ehg_1",
          durationMs: 5000,
          description: "@雾巷 雾半散,@沈砚 转身离去,@顾晚秋 立在原地,稿件抱在胸前",
          shotSize: "中景",
          cameraMove: "固定",
          lighting: "灰白晨雾,光斑斑驳",
          dialogue: [
            { id: "l_demo_16", speaker: "沈砚", text: "顾小姐,有些稿子,压下来比登出来更贵。" },
            { id: "l_demo_17", speaker: "旁白", text: "那页稿纸后来一直锁在她的抽屉里,和半场雾一起,没有散,也没有刊。" },
          ],
          sfx: "远去的脚步声",
        },
      ],
      effects: [],
    },
    {
      // 镜象:两线共享的坏结局(旁白视角,POV 无关)
      id: "end_lost",
      title: "葬身雾夜",
      intent: "坏结局:人没入雾中,成为第四个失踪者。",
      beats: [
        {
          id: "b_el_1",
          durationMs: 5000,
          description: "@雾巷 深夜,浓雾合拢。一顶礼帽落在青石板上,白衣轮廓没入雾中",
          shotSize: "远景",
          cameraMove: "移",
          lighting: "路灯熄灭,只剩雾中微光",
          dialogue: [
            { id: "l_demo_18", speaker: "旁白", text: "第二天清晨,人们只在巷口找到一顶礼帽。雾都的失踪名单,又添了一行。" },
          ],
          sfx: "雾笛低鸣,滴水声渐弱",
        },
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
