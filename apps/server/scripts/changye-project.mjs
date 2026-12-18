/**
 * 完整剧本《长夜烬明》——双线多结局全特性验收件(ADR-028 结构,DSL v1)。
 * 古风权谋双主角:北狄质子萧彻(line_xiao)× 镇北遗孤谢明玦(line_xie)。
 * - 四处主角交集:宫宴(镜象共享)+ 走廊夜话/猎场惊变/金殿对峙(兄弟镜,同事件双视角)
 * - 五变量:war/hearts(全局)+ 双向 trust(实体,对侧线驱动)+ shayi(实体,锁死联手结局)
 * - 每线 11~12 分镜节点、5 次选择卡、3 结局(含严守卫真结局「长夜烬明」)
 * - 至少一处 goto 跳镜:监押日常 → 棋局/校场试锋(bonus 镜)
 * 拍平分镜表(ADR-018):每拍一行,资产引用走 @(实体名),bgm 分镜级。
 */
import { Project, SCHEMA_VERSION, validateProject } from "@actiwave/dsl";

export const CHANGYE_PROJECT = Project.parse({
  schemaVersion: SCHEMA_VERSION,
  meta: {
    title: "长夜烬明",
    author: "凌波演示",
    synopsis:
      "质胤十年的北狄王子 × 满门战死的女将军。宫变前夜,两个最不可能联手的人决定赌一次。双线叙事、五次抉择、六个结局——你们的选择,决定长夜之后有没有天亮。",
    tags: ["古风", "权谋", "双线", "demo"],
  },
  premise:
    "大胤王朝,北境十二城沦陷于北狄。十年前「雁门之败」,镇北军三万将士无一生还,主帅谢氏满门战死,只有幼女谢明玦被亲兵拼死救出。两国签下《白登之盟》:岁币三十万,北狄遣三王子萧彻入胤为质。十年后,北狄老可汗暴毙,大王子弑父夺位,一面密令胤京暗桩除掉萧彻,一面陈兵雁门准备撕约南侵;大胤皇帝老迈,议和派丞相裴衍主政,暗中早与新汗通了款曲。基调:冷冽、克制、庙堂与江湖的重量并存;雪、烛火、剑与棋是核心意象。禁忌:不出现超自然力量;权谋的胜负必须落在人的选择上。",
  style: { prompt: "中式古风权谋,水墨工笔混合,冷青与暗金色调,雪夜与烛光质感,电影感构图" },
  variables: [
    { key: "war", type: "number", initial: 5, min: 0, max: 10, description: "战和天平(全局):主战派占上风的程度,左右朝局走向" },
    { key: "hearts", type: "number", initial: 3, min: 0, max: 10, description: "人心所向(全局):证据与担当换来的朝野人心" },
    { key: "trust", entity: "xie_mingjue", type: "number", initial: 0, min: 0, max: 6, description: "谢明玦对萧彻的信任(萧彻线驱动)" },
    { key: "trust", entity: "xiao_che", type: "number", initial: 0, min: 0, max: 6, description: "萧彻对谢明玦的信任(谢明玦线驱动)" },
    { key: "shayi", entity: "xie_mingjue", type: "number", initial: 2, min: 0, max: 6, description: "谢明玦的杀意(萧彻线驱动):过盛则锁死联手结局" },
  ],
  selection: {
    prompt: "大胤与北狄的十年盟约即将破碎。选择你的视角——",
    candidates: [
      {
        character: "xiao_che",
        intro: "北狄三王子,质胤十年。表面醉心诗酒,实则步步为营——这一次,他要赌一个不再打仗的天下。",
        storyline: "line_xiao",
      },
      {
        character: "xie_mingjue",
        intro: "大胤最年轻的女将军,镇北军遗孤。四十七块牌位,一把刀,等一场迟到了十年的北伐。",
        storyline: "line_xie",
      },
    ],
  },
  codex: [
    {
      id: "xiao_che",
      type: "character",
      name: "萧彻",
      profile:
        "北狄三王子,质胤十年,28 岁。表面温润颓唐、醉心诗酒,实则心思深沉、步步为营。深知自己是大胤的筹码、王兄的靶子。目标:活着归国,夺回王位,终结这场两败俱伤的战争。口头禅:「棋可以输,局不能死。」",
      visual: {
        prompt: "古风青年男子,北狄王子,月白长袍,玉冠束发,面容温润,眼神深沉",
        slots: [
          { slot: "portrait", asset: { assetId: "ast_cy_xiao_portrait" }, prompt: "头像特写,眉目温润,眼底藏锋" },
          { slot: "full_front", asset: { assetId: "ast_cy_xiao_front" }, prompt: "正面全身,月白长袍,负手而立" },
        ],
      },
      audio: { voice: "温和低沉,语速缓,字字留三分" },
    },
    {
      id: "xie_mingjue",
      type: "character",
      name: "谢明玦",
      profile:
        "大胤最年轻的女将军,镇北军遗孤,26 岁。刚烈寡言,恨北狄入骨——当年受降书上签字的正是萧彻之父。白天是朝堂的利剑,夜里是祠堂的女儿。目标:北伐,复仇,雪国耻。口头禅:「谢家军的刀,不向内。」",
      visual: {
        prompt: "古风女将军,玄色轻甲,高束马尾,眉目锋利,腰间佩刀",
        slots: [
          { slot: "portrait", asset: { assetId: "ast_cy_xie_portrait" }, prompt: "头像特写,眉目锋利,目光如刀" },
          { slot: "full_front", asset: { assetId: "ast_cy_xie_front" }, prompt: "正面全身,玄甲按剑" },
        ],
      },
      audio: { voice: "清冷短促,掷地有声" },
    },
    {
      id: "pei_yan",
      type: "character",
      name: "裴衍",
      profile:
        "大胤丞相,议和派首脑,60 岁。三朝元老,笑容温和,手段阴狠。暗中与北狄新汗通款:他需要一个虚弱的朝廷,来换一个永不被清算的相位。",
      visual: {
        prompt: "古风老者丞相,紫色官袍,白须垂胸,笑容温和,眼神阴冷",
        slots: [
          { slot: "portrait", asset: { assetId: "ast_cy_pei_portrait" }, prompt: "头像特写,含笑,眼神阴冷" },
          { slot: "full_front", asset: { assetId: "ast_cy_pei_front" }, prompt: "正面全身,紫袍玉笏" },
        ],
      },
      audio: { voice: "慢条斯理,笑声黏腻" },
    },
    {
      id: "ashina_yun",
      type: "character",
      name: "阿史那云",
      profile:
        "北狄使团副使,45 岁,萧彻母亲旧部。随质子在胤十年,是唯一真心向着萧彻的人。表面替新汗传话,暗里替旧主之子留后路。",
      visual: {
        prompt: "北狄装束的中年密使,皮裘辫发,饱经风霜,眼神复杂",
        slots: [{ slot: "portrait", asset: { assetId: "ast_cy_yun_portrait" }, prompt: "头像特写,风霜面容" }],
      },
      audio: { voice: "沙哑,带草原口音" },
    },
    {
      id: "sc_hostel",
      type: "scene",
      name: "质子府",
      profile: "胤京西南角的清冷府邸,高墙深院,门前常年有禁军「护卫」。院中一株梅树,是萧彻亲手所栽。",
      visual: {
        prompt: "古风中式庭院,高墙深院,一株梅树,积雪,清冷孤寂",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_hostel" }, prompt: "庭院全景,雪落梅枝" }],
      },
      audio: { ambience: "风声,远处更鼓" },
    },
    {
      id: "sc_banquet",
      type: "scene",
      name: "大庆殿",
      profile: "皇宫正殿之一,夜宴之所。千盏宫灯,金碧辉煌,丝竹声里各怀鬼胎。",
      visual: {
        prompt: "古风宫殿夜宴,千盏宫灯,金碧辉煌,文武分列两班",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_banquet" }, prompt: "大殿夜宴全景" }],
      },
      audio: { ambience: "丝竹,觥筹交错" },
    },
    {
      id: "sc_corridor",
      type: "scene",
      name: "长廊",
      profile: "大庆殿外的九曲长廊,宴散后最安静的地方,雪粒打在廊柱上。",
      visual: {
        prompt: "古风宫苑长廊雪夜,廊柱连绵,廊灯昏黄,雪粒斜飞",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_corridor" }, prompt: "雪夜长廊纵深" }],
      },
      audio: { ambience: "雪粒击柱,远处宴乐渐弱" },
    },
    {
      id: "sc_palace",
      type: "scene",
      name: "金殿",
      profile: "太极殿,大胤朝政所在。龙椅高踞,丹墀森严,满殿的柱子和满殿的心思一样多。",
      visual: {
        prompt: "古风皇宫正殿,龙椅高踞,丹墀森严,巨柱盘龙",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_palace" }, prompt: "正殿全景,庄严肃穆" }],
      },
      audio: { ambience: "空旷回响,甲叶轻响" },
    },
    {
      id: "sc_manor",
      type: "scene",
      name: "将军府",
      profile: "谢府。祠堂里供着四十七块牌位,长明灯十年未熄;校场上兵器架森然,雪落无声。",
      visual: {
        prompt: "古风将军府邸,祠堂长明灯,校场兵器架,肃穆萧索",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_manor" }, prompt: "府邸祠堂与校场" }],
      },
      audio: { ambience: "香灰轻落,风过旗杆" },
    },
    {
      id: "sc_hunt",
      type: "scene",
      name: "西山猎场",
      profile: "皇家冬猎围场,雪原辽阔,林木幽深。旌旗蔽野的地方,最适合藏一支冷箭。",
      visual: {
        prompt: "雪原猎场,旌旗蔽野,远处山林幽深,马蹄扬起雪雾",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_hunt" }, prompt: "雪原围场全景" }],
      },
      audio: { ambience: "马蹄,号角,风过林梢" },
    },
    {
      id: "sc_prison",
      type: "scene",
      name: "天牢",
      profile: "诏狱最深处,石壁渗寒,火把将熄。关过王侯,也关过真相。",
      visual: {
        prompt: "古风地牢,石壁渗寒,铁栅,火把昏黄,光影幢幢",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_prison" }, prompt: "地牢纵深,铁栅森森" }],
      },
      audio: { ambience: "滴水,锁链轻响" },
    },
    {
      id: "sc_wall",
      type: "scene",
      name: "胤京城头",
      profile: "京城北墙,雪后初晴时可见万家灯火。送别与密约,都发生在这里。",
      visual: {
        prompt: "古风城墙城头雪夜,城下万家灯火,天际微白",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_wall" }, prompt: "城头远眺,灯火与雪" }],
      },
      audio: { ambience: "风声,更鼓,远处市声" },
    },
    {
      id: "sc_yanmen",
      type: "scene",
      name: "雁门关",
      profile: "北境第一雄关。城墙上箭痕犹在,关外就是北狄的草场。谢家三万人埋骨于此。",
      visual: {
        prompt: "古风边关雄城,断箭残旗,雪覆城墙,关外草原苍茫",
        slots: [{ slot: "establishing", asset: { assetId: "ast_cy_yanmen" }, prompt: "雄关雪景,苍凉壮阔" }],
      },
      audio: { ambience: "朔风呼啸,号角悠远" },
    },
  ],
  storylines: [
    {
      id: "line_xiao",
      title: "萧彻线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_s0", kind: "shot", shot: "s0_prologue" },
          { id: "n_s1", kind: "shot", shot: "s1_xiao" },
          { id: "n_s2", kind: "shot", shot: "s2_xiao" },
          { id: "n_bn", kind: "shot", shot: "s_banquet" },
          { id: "n_s3", kind: "shot", shot: "s3_xiao" },
          { id: "n_s4", kind: "shot", shot: "s4_xiao" },
          { id: "n_s4b", kind: "shot", shot: "s4b_xiao" },
          { id: "n_s5", kind: "shot", shot: "s5_xiao" },
          { id: "n_s6", kind: "shot", shot: "s6_xiao" },
          { id: "n_s7", kind: "shot", shot: "s7_xiao" },
          { id: "n_s8", kind: "shot", shot: "s8_xiao" },
          { id: "n_s9", kind: "shot", shot: "s9_xiao" },
          { id: "n_dawn", kind: "ending", shot: "end_xiao_dawn" },
          { id: "n_king", kind: "ending", shot: "end_xiao_king" },
          { id: "n_dead", kind: "ending", shot: "end_xiao_dead" },
        ],
        edges: [
          { from: "n_start", to: "n_s0" },
          { from: "n_s0", to: "n_s1" },
          { from: "n_s1", to: "n_s2" },
          { from: "n_s2", to: "n_bn" },
          { from: "n_bn", to: "n_s3" },
          { from: "n_s3", to: "n_s4" },
          { from: "n_s4", to: "n_s5" },
          { from: "n_s4b", to: "n_s5" },
          { from: "n_s5", to: "n_s6" },
          { from: "n_s6", to: "n_s7" },
          { from: "n_s7", to: "n_s8" },
          { from: "n_s8", to: "n_s9" },
          {
            from: "n_s9",
            to: "n_dawn",
            guard: {
              all: [
                { var: "trust", entity: "xie_mingjue", op: "gte", value: 5 },
                { var: "hearts", op: "gte", value: 6 },
                { var: "shayi", entity: "xie_mingjue", op: "lte", value: 3 },
              ],
            },
            label: "互信深且人心归",
          },
          { from: "n_s9", to: "n_king", guard: { var: "trust", entity: "xie_mingjue", op: "gte", value: 3 }, label: "半信半疑" },
          { from: "n_s9", to: "n_dead", label: "信任崩塌" },
        ],
      },
    },
    {
      id: "line_xie",
      title: "谢明玦线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_s0", kind: "shot", shot: "s0_prologue" },
          { id: "n_s1", kind: "shot", shot: "s1_xie" },
          { id: "n_s2", kind: "shot", shot: "s2_xie" },
          { id: "n_bn", kind: "shot", shot: "s_banquet" },
          { id: "n_s3", kind: "shot", shot: "s3_xie" },
          { id: "n_s4", kind: "shot", shot: "s4_xie" },
          { id: "n_s4b", kind: "shot", shot: "s4b_xie" },
          { id: "n_s5", kind: "shot", shot: "s5_xie" },
          { id: "n_s6", kind: "shot", shot: "s6_xie" },
          { id: "n_s7", kind: "shot", shot: "s7_xie" },
          { id: "n_s8", kind: "shot", shot: "s8_xie" },
          { id: "n_s9", kind: "shot", shot: "s9_xie" },
          { id: "n_dawn", kind: "ending", shot: "end_xie_dawn" },
          { id: "n_retire", kind: "ending", shot: "end_xie_retire" },
          { id: "n_martyr", kind: "ending", shot: "end_xie_martyr" },
        ],
        edges: [
          { from: "n_start", to: "n_s0" },
          { from: "n_s0", to: "n_s1" },
          { from: "n_s1", to: "n_s2" },
          { from: "n_s2", to: "n_bn" },
          { from: "n_bn", to: "n_s3" },
          { from: "n_s3", to: "n_s4" },
          { from: "n_s4", to: "n_s5" },
          { from: "n_s4b", to: "n_s5" },
          { from: "n_s5", to: "n_s6" },
          { from: "n_s6", to: "n_s7" },
          { from: "n_s7", to: "n_s8" },
          { from: "n_s8", to: "n_s9" },
          {
            from: "n_s9",
            to: "n_dawn",
            guard: {
              all: [
                { var: "trust", entity: "xiao_che", op: "gte", value: 5 },
                { var: "war", op: "gte", value: 6 },
              ],
            },
            label: "互信深且战意足",
          },
          { from: "n_s9", to: "n_retire", guard: { var: "trust", entity: "xiao_che", op: "gte", value: 3 }, label: "信而未深" },
          { from: "n_s9", to: "n_martyr", label: "孤军无援" },
        ],
      },
    },
  ],
  shots: [
    // ---------- 镜象共享镜(POV 无关,无 choices/effects) ----------
    {
      id: "s0_prologue",
      title: "长夜·序幕",
      intent: "建立世界:雁门之败、白登之盟、十年质子(与视角无关)。",
      beats: [
        {
          id: "b_s0_1",
          durationMs: 5000,
          description: "@雁门关 雪夜,残破的镇北军旗斜插在城头,雪盖住城墙下的箭簇与断刀",
          shotSize: "大远景",
          cameraMove: "推",
          cameraMoveNote: "极缓推向残旗,止于旗面撕裂处",
          lighting: "冷青雪色,旗面暗红",
          dialogue: [
            { id: "l_cy_1", speaker: "旁白", text: "大胤元朔十年,北狄铁骑破雁门,镇北军三万将士无一生还。同年,两国签下《白登之盟》:岁币三十万,质子一人。" },
          ],
          sfx: "风雪呼啸,远处号角",
        },
        {
          id: "b_s0_2",
          durationMs: 5000,
          description: "@质子府 十年后,冬夜。一灯如豆,@萧彻 临窗而立,窗上结着冰花",
          shotSize: "全景",
          cameraMove: "固定",
          lighting: "烛光暖黄,窗外雪光冷青",
          dialogue: [
            { id: "l_cy_2", speaker: "旁白", text: "十年后,北狄老可汗暴毙,使团南下『贺寿』。胤京城里的每一个人,都闻到了硝烟味。" },
          ],
          sfx: "更鼓三声",
        },
      ],
      effects: [],
      bgm: { prompt: "古琴低音铺底,风雪环境声,苍凉压抑" },
    },
    {
      id: "s_banquet",
      title: "宫宴·初遇",
      intent: "镜象交集①:使团发难羞辱质子,谢明玦当众拔剑——两条线共同的起点事件。",
      beats: [
        {
          id: "b_bn_1",
          durationMs: 5000,
          description: "@大庆殿 夜宴,北狄使团入殿,满朝文武分列两班,@裴衍 亲自迎宾",
          shotSize: "全景",
          cameraMove: "环绕",
          cameraMoveNote: "沿殿柱缓移一周,展夜宴全貌,止于使团入殿",
          lighting: "宫灯千盏,金碧辉煌",
          dialogue: [
            { id: "l_cy_3", speaker: "裴衍", text: "可汗寿辰,两国同贺。来人,为北狄的贵客斟酒。" },
            { id: "l_cy_4", speaker: "旁白", text: "丝竹声里,每个人脸上都挂着笑,每个人袖子里都藏着刀。" },
          ],
          sfx: "丝竹,觥筹交错",
        },
        {
          id: "b_bn_2",
          durationMs: 5000,
          description: "@阿史那云 出列,高举北狄国书,殿内丝竹声戛然而止",
          shotSize: "中近景",
          cameraMove: "推",
          lighting: "国书暗红,殿灯惨白",
          dialogue: [
            { id: "l_cy_5", speaker: "阿史那云", text: "新汗有令:质子萧彻私通胤臣、意图叛国。请陛下,将此獠交还使团处置。" },
          ],
          sfx: "丝竹骤停,环佩轻响",
        },
        {
          id: "b_bn_3",
          durationMs: 5000,
          description: "死寂中,@谢明玦 按剑出列,一剑斩断使臣玉带,玉带坠地",
          shotSize: "中景",
          cameraMove: "固定",
          lighting: "剑光一线",
          dialogue: [
            { id: "l_cy_6", speaker: "谢明玦", text: "我大胤的质子,轮不到北狄来杀。" },
            { id: "l_cy_7", speaker: "萧彻", text: "(轻声)多谢将军。" },
            { id: "l_cy_8", speaker: "旁白", text: "满殿死寂。这一剑斩断的不是玉带,是所有人的退路。" },
          ],
          sfx: "剑鸣,玉带坠地",
        },
      ],
      effects: [],
    },
    // ---------- 萧彻线 ----------
    {
      id: "s1_xiao",
      title: "质子府·十年",
      intent: "萧彻视角开场:十年隐忍的人设与处境。",
      beats: [
        {
          id: "b_s1x_1",
          durationMs: 5000,
          description: "@质子府 清晨,@萧彻 在梅树下练字,笔锋沉稳",
          shotSize: "中景",
          cameraMove: "移",
          lighting: "晨光清冷,墨香浮尘",
          dialogue: [
            { id: "l_cy_9", speaker: "萧彻", text: "第十年了。这株梅,是我亲手栽的。" },
            { id: "l_cy_10", speaker: "旁白", text: "质子的日子,是数着过的。三千六百五十天,他一天都没有忘。" },
          ],
          sfx: "笔尖沙沙,风过梅枝",
        },
        {
          id: "b_s1x_2",
          durationMs: 4000,
          description: "@质子府 门外卫兵换岗,甲叶摩擦声传来,@萧彻 不动声色地合上字帖",
          shotSize: "近景",
          cameraMove: "固定",
          lighting: "晨光照字,字如刀刻",
          dialogue: [{ id: "l_cy_11", speaker: "萧彻", text: "他们说我醉心诗酒。很好——让他们继续说。" }],
          sfx: "甲叶碰撞,脚步声远去",
        },
      ],
      effects: [],
    },
    {
      id: "s2_xiao",
      title: "密信",
      intent: "阴谋揭幕:新汗密令刺杀胤帝嫁祸萧彻;第一个抉择——留证据还是烧把柄。",
      beats: [
        {
          id: "b_s2x_1",
          durationMs: 5000,
          description: "深夜,@阿史那云 翻墙而入,跪在 @萧彻 面前,呈上一枚蜡丸",
          shotSize: "中近景",
          cameraMove: "推",
          lighting: "烛火摇曳,人影投在窗纸上",
          dialogue: [
            { id: "l_cy_12", speaker: "阿史那云", text: "殿下,新汗的密令。" },
            { id: "l_cy_13", speaker: "萧彻", text: "你冒死送来,想必不是贺词。" },
          ],
          sfx: "夜风,瓦片轻响",
        },
        {
          id: "b_s2x_2",
          durationMs: 5000,
          description: "@萧彻 展开密信,烛花爆了一声",
          shotSize: "特写",
          cameraMove: "固定",
          lighting: "烛光映字,字迹如刀",
          dialogue: [
            { id: "l_cy_14", speaker: "萧彻", text: "上元夜,配合死士,取胤帝性命……他要的不是我归国,是两国开战的借口。" },
            { id: "l_cy_15", speaker: "阿史那云", text: "事成,迎您归国。这是新汗的原话。" },
          ],
          sfx: "烛花爆裂",
        },
      ],
      choices: [
        {
          id: "ch_s2x",
          anchorBeat: "b_s2x_2",
          narration: "蜡丸在掌心,很轻,也很重。这封信,留,还是不留?",
          options: [
            { id: "opt_s2x_keep", label: "留下密信——这是日后扳倒阴谋的铁证", effects: [{ key: "hearts", op: "add", value: 2 }] },
            { id: "opt_s2x_burn", label: "投入烛火——这盆脏水,我不沾", effects: [{ key: "war", op: "add", value: -1 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s3_xiao",
      title: "走廊夜话·萧彻",
      intent: "兄弟镜交集②(萧彻视角):他看见她的杀意与试探,赌一次交底。",
      beats: [
        {
          id: "b_s3x_1",
          durationMs: 5000,
          description: "@长廊 宴散,雪粒打在廊柱上。@谢明玦 按剑立在廊下,像一柄未出鞘的刀",
          shotSize: "中远景",
          cameraMove: "移",
          lighting: "雪夜冷青,廊灯昏黄",
          dialogue: [
            { id: "l_cy_16", speaker: "谢明玦", text: "方才殿上,我不是为你拔剑。" },
            { id: "l_cy_17", speaker: "萧彻", text: "我知道。将军是为大胤的体面。" },
          ],
          sfx: "雪粒击柱",
        },
        {
          id: "b_s3x_2",
          durationMs: 5000,
          description: "@谢明玦 转过身,目光如刀,@萧彻 袖中的手微微收紧",
          shotSize: "近景",
          cameraMove: "推",
          lighting: "剑穗微晃,目光如刃",
          dialogue: [
            { id: "l_cy_18", speaker: "谢明玦", text: "我查过你。十年了,你没有一天不想归国。" },
            { id: "l_cy_19", speaker: "旁白", text: "萧彻看着她——这双眼睛里有雁门的雪,有三万座坟。他忽然想把一切都说出来。" },
          ],
          sfx: "",
        },
      ],
      choices: [
        {
          id: "ch_s3x",
          anchorBeat: "b_s3x_2",
          narration: "她按剑的手没有松开。说,还是不说?",
          options: [
            {
              id: "opt_s3x_truth",
              label: "交底:新汗要刺杀皇帝,再把血涂在我身上",
              effects: [
                { key: "trust", entity: "xie_mingjue", op: "add", value: 2 },
                { key: "shayi", entity: "xie_mingjue", op: "add", value: -1 },
              ],
            },
            {
              id: "opt_s3x_probe",
              label: "试探:将军若想杀我,今夜是最好的时机",
              effects: [{ key: "shayi", entity: "xie_mingjue", op: "add", value: 1 }],
            },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s4_xiao",
      title: "监押日常",
      intent: "关系推进:她奉命监押,他以柔克刚;可选 goto 棋局加戏。",
      beats: [
        {
          id: "b_s4x_1",
          durationMs: 5000,
          description: "@质子府 门前卫兵换了两倍,@谢明玦 按剑走进院子,靴底碾过积雪",
          shotSize: "全景",
          cameraMove: "跟",
          lighting: "冬日白昼,天光惨白",
          dialogue: [
            { id: "l_cy_20", speaker: "旁白", text: "翌日圣旨:质子萧彻禁足府中,由谢明玦亲自监押。" },
            { id: "l_cy_21", speaker: "谢明玦", text: "从今日起,你的出入,由我看着。" },
            { id: "l_cy_22", speaker: "萧彻", text: "求之不得。" },
          ],
          sfx: "靴底碾雪",
        },
      ],
      choices: [
        {
          id: "ch_s4x",
          anchorBeat: "b_s4x_1",
          narration: "她在石桌对面坐下,盯着你看了很久,像在验一件兵器。",
          options: [
            { id: "opt_s4x_accept", label: "由她打量——给她斟一盏热茶", effects: [{ key: "trust", entity: "xie_mingjue", op: "add", value: 1 }] },
            {
              id: "opt_s4x_chess",
              label: "摆开棋局:将军可愿手谈一局?",
              effects: [
                { key: "trust", entity: "xie_mingjue", op: "add", value: 1 },
                { key: "shayi", entity: "xie_mingjue", op: "add", value: 1 },
              ],
              goto: "s4b_xiao",
            },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s4b_xiao",
      title: "棋局",
      intent: "bonus 镜(goto 专属):一局和棋,两个处处留退路的人。",
      beats: [
        {
          id: "b_s4bx_1",
          durationMs: 5000,
          description: "@质子府 石桌上棋枰铺开,黑白错落,@谢明玦 执黑,@萧彻 执白",
          shotSize: "中近景",
          cameraMove: "固定",
          lighting: "冬阳照枰,黑白分明",
          dialogue: [
            { id: "l_cy_23", speaker: "萧彻", text: "将军执黑先行。" },
            { id: "l_cy_24", speaker: "谢明玦", text: "……你的棋风像你的人,处处留退路。" },
            { id: "l_cy_25", speaker: "萧彻", text: "因为我输不起。" },
          ],
          sfx: "棋子落枰",
        },
        {
          id: "b_s4bx_2",
          durationMs: 4500,
          description: "一局终了,和棋。@谢明玦 收剑起身,走到门口又停下",
          shotSize: "中景",
          cameraMove: "拉",
          lighting: "夕阳入廊,背影孤直",
          dialogue: [
            { id: "l_cy_26", speaker: "谢明玦", text: "雁门那一战,我父亲本可以撤。" },
            { id: "l_cy_27", speaker: "旁白", text: "她没有回头。雪落在她的甲上,没有化。" },
          ],
          sfx: "棋子入奁",
        },
      ],
      effects: [],
    },
    {
      id: "s5_xiao",
      title: "猎场惊变·萧彻",
      intent: "兄弟镜交集③(萧彻视角):他认出狼卫手法,信息差成立;救她还是藏拙。",
      beats: [
        {
          id: "b_s5x_1",
          durationMs: 5000,
          description: "@西山猎场 冬猎,旌旗蔽野。@裴衍 含笑举杯,遥遥指向 @萧彻",
          shotSize: "远景",
          cameraMove: "摇",
          lighting: "雪原刺目,旗色猎猎",
          dialogue: [
            { id: "l_cy_28", speaker: "裴衍", text: "殿下远道而来,不妨一试身手?" },
            { id: "l_cy_29", speaker: "旁白", text: "这场冬猎是裴衍奏请的。猎场,是杀人的好地方。" },
          ],
          sfx: "马蹄,号角",
        },
        {
          id: "b_s5x_2",
          durationMs: 5000,
          description: "鹿群惊奔,@萧彻 瞥见林间一点寒光——箭指的却是护在御驾前的 @谢明玦",
          shotSize: "近景",
          cameraMove: "手持",
          cameraMoveNote: "急晃跟拍,随目光锁定林间寒光",
          lighting: "林间阴影,寒光一线",
          dialogue: [{ id: "l_cy_30", speaker: "萧彻", text: "先除护驾的人……是狼卫的手法!" }],
          sfx: "弓弦骤响",
        },
      ],
      choices: [
        {
          id: "ch_s5x",
          anchorBeat: "b_s5x_2",
          narration: "箭已在弦。她的背,对着那片林子。",
          options: [
            {
              id: "opt_s5x_save",
              label: "纵马撞开她——这一箭,我替她接",
              effects: [
                { key: "trust", entity: "xie_mingjue", op: "add", value: 2 },
                { key: "hearts", op: "add", value: 2 },
              ],
            },
            { id: "opt_s5x_watch", label: "按兵不动——我不能暴露", effects: [{ key: "shayi", entity: "xie_mingjue", op: "add", value: 2 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s6_xiao",
      title: "狱中密约",
      intent: "信任总账:她夜探天牢,要一个答案;立誓还是留后路。",
      beats: [
        {
          id: "b_s6x_1",
          durationMs: 5500,
          description: "@天牢 深夜,锁链轻响。@谢明玦 一身便服立在牢门外,手里拎着一盏灯",
          shotSize: "中景",
          cameraMove: "推",
          lighting: "灯火如豆,牢影幢幢",
          dialogue: [
            { id: "l_cy_31", speaker: "旁白", text: "猎场惊变的当夜,萧彻以『通敌』罪下天牢——裴衍的手笔。" },
            { id: "l_cy_32", speaker: "谢明玦", text: "猎场的刺客,你知道是谁。" },
            { id: "l_cy_33", speaker: "萧彻", text: "我王兄的狼卫。他要皇帝死,要两国开战,也要我死。" },
          ],
          sfx: "锁链,滴水",
        },
      ],
      choices: [
        {
          id: "ch_s6x",
          anchorBeat: "b_s6x_1",
          narration: "牢门的铁锁冰凉。她握着钥匙,在等一个答案。",
          options: [
            {
              id: "opt_s6x_oath",
              label: "立誓:助我归国,我还大胤一个不再南侵的北狄",
              effects: [
                { key: "trust", entity: "xie_mingjue", op: "add", value: 2 },
                { key: "hearts", op: "add", value: 1 },
              ],
            },
            {
              id: "opt_s6x_hedge",
              label: "留后路:空话我不说,将军自己看",
              effects: [{ key: "shayi", entity: "xie_mingjue", op: "add", value: 1 }],
            },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s7_xiao",
      title: "兵变前夜",
      intent: "危机引爆:裴衍宫变在即,萧彻传信谢明玦——金殿见。",
      beats: [
        {
          id: "b_s7x_1",
          durationMs: 5000,
          description: "@天牢 五更,@阿史那云 浑身是血地扑到牢门前",
          shotSize: "近景",
          cameraMove: "手持",
          lighting: "火把将熄,血色暗红",
          dialogue: [
            { id: "l_cy_34", speaker: "阿史那云", text: "殿下!裴衍反了——今夜宫变,杀帝,再嫁祸北狄!" },
            { id: "l_cy_35", speaker: "萧彻", text: "传信谢明玦。告诉她——金殿见。" },
          ],
          sfx: "粗重喘息,远处马蹄",
        },
        {
          id: "b_s7x_2",
          durationMs: 4000,
          description: "@萧彻 起身,拍去囚衣上的草屑,望向东方微白的天",
          shotSize: "中景",
          cameraMove: "升降",
          lighting: "一线天光落入牢中",
          dialogue: [{ id: "l_cy_36", speaker: "旁白", text: "十年的棋,就在这一夜收网。赢了,是生路;输了,雁门关外,又是一场大雪。" }],
          sfx: "五更鼓",
        },
      ],
      effects: [],
    },
    {
      id: "s8_xiao",
      title: "金殿对峙·萧彻",
      intent: "兄弟镜交集④(萧彻视角,高潮):自投罗网的质子,对掀桌子的丞相。",
      beats: [
        {
          id: "b_s8x_1",
          durationMs: 5000,
          description: "@金殿 裴衍率私兵上殿,龙椅上空空如也,满朝文武噤声",
          shotSize: "全景",
          cameraMove: "推",
          lighting: "殿灯惨白,甲光森冷",
          dialogue: [{ id: "l_cy_37", speaker: "裴衍", text: "陛下遇刺重伤,凶手正是北狄质子!与本相拿下——" }],
          sfx: "甲叶如潮",
        },
        {
          id: "b_s8x_2",
          durationMs: 5000,
          description: "@金殿 殿门大开,@萧彻 一身囚衣走入,满朝哗然",
          shotSize: "中远景",
          cameraMove: "移",
          lighting: "殿门天光逆光,囚衣如旗",
          dialogue: [
            { id: "l_cy_38", speaker: "萧彻", text: "裴相。你要的『凶手』,自己来了。" },
            { id: "l_cy_39", speaker: "裴衍", text: "好,好一个自投罗网。" },
          ],
          sfx: "满朝抽气声",
        },
      ],
      choices: [
        {
          id: "ch_s8x",
          anchorBeat: "b_s8x_2",
          narration: "满朝的目光压在你身上。裴衍的笑,纹丝不动。",
          options: [
            {
              id: "opt_s8x_expose",
              label: "当殿呈上密信与狼卫令牌——揭发裴衍通敌",
              effects: [
                { key: "hearts", op: "add", value: 2 },
                { key: "war", op: "add", value: 1 },
              ],
            },
            { id: "opt_s8x_endure", label: "隐忍:先活下来,账,以后再算", effects: [{ key: "hearts", op: "add", value: 1 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s9_xiao",
      title: "城头夜话",
      intent: "结局分叉点:雪停,城头一诺;三个结局由变量守卫分流。",
      beats: [
        {
          id: "b_s9x_1",
          durationMs: 5500,
          description: "@胤京城头 宫变平息,雪停了。@谢明玦 与 @萧彻 并肩立在城头,城下万家灯火",
          shotSize: "远景",
          cameraMove: "固定",
          lighting: "雪后初晴,灯火暖黄",
          dialogue: [
            { id: "l_cy_40", speaker: "谢明玦", text: "北狄使团明早离京。你可以跟他们走。" },
            { id: "l_cy_41", speaker: "萧彻", text: "你愿意放我走?" },
            { id: "l_cy_42", speaker: "谢明玦", text: "不是放。是我信你最后一次。" },
          ],
          sfx: "风声,更鼓",
        },
        {
          id: "b_s9x_2",
          durationMs: 4000,
          description: "@萧彻 望向北方的夜空,长吁一口气,白雾散开",
          shotSize: "近景",
          cameraMove: "拉",
          lighting: "天际微白",
          dialogue: [{ id: "l_cy_43", speaker: "旁白", text: "长夜将尽。天亮之后,是战是和,是生是死,都有答案了。" }],
          sfx: "风渐息",
        },
      ],
      effects: [],
    },
    {
      id: "end_xiao_dawn",
      title: "长夜烬明",
      intent: "萧彻线真结局:联手平叛,归国继位,重签平等之约。",
      beats: [
        {
          id: "b_exd_1",
          durationMs: 6000,
          description: "@雁门关 三年后,春。@萧彻 一身王服立于关下,与大胤会盟,重订盟约",
          shotSize: "大远景",
          cameraMove: "升降",
          lighting: "春日暖阳,关城如新",
          dialogue: [
            { id: "l_cy_44", speaker: "旁白", text: "三年后,北狄新王萧彻与大胤会盟雁门,重订盟约:互市通商,十年不战。" },
            { id: "l_cy_45", speaker: "萧彻", text: "这一局棋,总有人要把它下完。" },
          ],
          sfx: "春风,远钟",
        },
        {
          id: "b_exd_2",
          durationMs: 4500,
          description: "案上一局残棋,黑白分明,一旁放着大胤的瓷盏",
          shotSize: "特写",
          cameraMove: "固定",
          lighting: "暖阳照枰",
          dialogue: [{ id: "l_cy_46", speaker: "旁白", text: "谢明玦没有来。她托人带来一局没有下完的棋,和一句话:棋收好了,等你来下。" }],
          sfx: "",
        },
      ],
      effects: [],
    },
    {
      id: "end_xiao_king",
      title: "孤王归国",
      intent: "萧彻线中结局:独自归国夺位成功,烽烟未熄。",
      beats: [
        {
          id: "b_exk_1",
          durationMs: 6000,
          description: "北狄王帐,@萧彻 独自坐上汗位,帐外风雪,阶下无人敢抬头",
          shotSize: "全景",
          cameraMove: "推",
          lighting: "王帐金顶,帐外雪光惨白",
          dialogue: [
            { id: "l_cy_47", speaker: "旁白", text: "萧彻归国,三年平定诸部,登上汗位。北狄不再南侵——可雁门关上的烽火,也再没有熄过。" },
            { id: "l_cy_48", speaker: "萧彻", text: "孤赢了王座。输了什么,孤不说。" },
          ],
          sfx: "风雪拍帐",
        },
      ],
      effects: [],
    },
    {
      id: "end_xiao_dead",
      title: "客死章台",
      intent: "萧彻线坏结局:信任崩塌,离京前夜一杯毒酒。",
      beats: [
        {
          id: "b_exdd_1",
          durationMs: 6000,
          description: "@质子府 雪夜,一只酒杯落在雪地里,梅树的花落了一半",
          shotSize: "中景",
          cameraMove: "固定",
          lighting: "冷月照雪,梅影横斜",
          dialogue: [
            { id: "l_cy_49", speaker: "旁白", text: "离京前夜,一杯毒酒送进了质子府。送酒的是谁——裴衍的残余、新汗的暗桩,还是她终究没有放下的杀意——再无人知晓。" },
            { id: "l_cy_50", speaker: "萧彻", text: "那株梅……明年还会开的。" },
          ],
          sfx: "雪落,更鼓声断",
        },
      ],
      effects: [],
    },
    // ---------- 谢明玦线 ----------
    {
      id: "s1_xie",
      title: "将军府·灵位",
      intent: "谢明玦视角开场:四十七块牌位与一场等了十年的北伐。",
      beats: [
        {
          id: "b_s1e_1",
          durationMs: 5000,
          description: "@将军府 祠堂,四十七块牌位森然排列,@谢明玦 一身素衣,上香",
          shotSize: "中景",
          cameraMove: "推",
          cameraMoveNote: "缓推过牌位,停在她执香的手",
          lighting: "长明灯昏黄,香烟缭绕",
          dialogue: [
            { id: "l_cy_51", speaker: "旁白", text: "谢府祠堂,供着四十七块牌位。谢明玦每天天亮前上三炷香,十年,没有断过一天。" },
            { id: "l_cy_52", speaker: "谢明玦", text: "爹,哥哥们——北狄老可汗死了。新可汗,比老的更饿。" },
          ],
          sfx: "香灰轻落",
        },
        {
          id: "b_s1e_2",
          durationMs: 4000,
          description: "@将军府 廊下,旧部副将快步而来,递上军报",
          shotSize: "近景",
          cameraMove: "固定",
          lighting: "天光未亮,廊灯将熄",
          dialogue: [
            { id: "l_cy_53", speaker: "旧部", text: "将军,北狄使团入京了。" },
            { id: "l_cy_54", speaker: "谢明玦", text: "传令,玄甲营待命。" },
          ],
          sfx: "甲叶,晨风",
        },
      ],
      effects: [],
    },
    {
      id: "s2_xie",
      title: "朝堂之争",
      intent: "主战主和正面冲突;她的态度决定战和天平。",
      beats: [
        {
          id: "b_s2e_1",
          durationMs: 5500,
          description: "@金殿 早朝,@裴衍 手持玉笏出列,龙椅上的老皇帝昏昏欲睡",
          shotSize: "全景",
          cameraMove: "移",
          lighting: "晨光斜入大殿,尘埃浮动",
          dialogue: [
            { id: "l_cy_55", speaker: "裴衍", text: "北狄使团携重礼而来,天朝当以礼相待。北伐之说,徒耗国力,请陛下三思。" },
            { id: "l_cy_56", speaker: "谢明玦", text: "相爷的『礼』,是拿雁门十二城的百姓换的。" },
          ],
          sfx: "玉笏相击",
        },
      ],
      choices: [
        {
          id: "ch_s2e",
          anchorBeat: "b_s2e_1",
          narration: "龙椅上的皇帝咳了一声,没有说话。满朝都在等你的态度。",
          options: [
            {
              id: "opt_s2e_defy",
              label: "抗旨请战:臣愿立军令状,三月复雁门",
              effects: [
                { key: "war", op: "add", value: 2 },
                { key: "hearts", op: "add", value: 1 },
              ],
            },
            { id: "opt_s2e_endure", label: "隐忍:当庭谢罪,暗中备战", effects: [{ key: "hearts", op: "add", value: 1 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s3_xie",
      title: "走廊夜话·谢明玦",
      intent: "兄弟镜交集②(谢明玦视角):她看见他的隐忍与破绽,决定收剑还是亮剑。",
      beats: [
        {
          id: "b_s3e_1",
          durationMs: 5000,
          description: "@长廊 宴散,@谢明玦 故意落在最后,看着廊下那个月白身影",
          shotSize: "中远景",
          cameraMove: "移",
          lighting: "雪夜冷青,廊灯昏黄",
          dialogue: [
            { id: "l_cy_57", speaker: "旁白", text: "她查了这个质子十年:温和,谨慎,滴水不漏。可方才殿上使臣发难时,他先看的不是使臣——是皇帝。" },
            { id: "l_cy_58", speaker: "谢明玦", text: "方才殿上,我不是为你拔剑。" },
            { id: "l_cy_59", speaker: "萧彻", text: "我知道。将军是为大胤的体面。" },
          ],
          sfx: "雪粒击柱",
        },
        {
          id: "b_s3e_2",
          durationMs: 4500,
          description: "@谢明玦 按剑逼近一步,雪光映着剑脊",
          shotSize: "近景",
          cameraMove: "推",
          lighting: "剑脊映雪,寒光乍现",
          dialogue: [
            { id: "l_cy_60", speaker: "谢明玦", text: "我查过你。你在等一个机会。" },
            { id: "l_cy_61", speaker: "旁白", text: "剑已出鞘三寸。收,还是不收?" },
          ],
          sfx: "剑出鞘三寸",
        },
      ],
      choices: [
        {
          id: "ch_s3e",
          anchorBeat: "b_s3e_2",
          narration: "这个人的眼睛很静,静得像一口深井。",
          options: [
            { id: "opt_s3e_sheathe", label: "收剑:听他把话说完", effects: [{ key: "trust", entity: "xiao_che", op: "add", value: 2 }] },
            { id: "opt_s3e_press", label: "亮剑:质子殿下,你的图,画了几年了?", effects: [{ key: "war", op: "add", value: 1 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s4_xie",
      title: "监押·她的视角",
      intent: "关系推进:她翻遍质子府,只翻到一间太干净的牢;可选 goto 校场加戏。",
      beats: [
        {
          id: "b_s4e_1",
          durationMs: 5000,
          description: "@质子府 @谢明玦 把院子翻了个底朝天:诗稿、棋谱、一炉冷茶",
          shotSize: "中景",
          cameraMove: "移",
          lighting: "冬日白昼,天光惨白",
          dialogue: [
            { id: "l_cy_62", speaker: "旁白", text: "太干净了。干净得像一间牢——或者,像一个准备了十年的人。" },
            { id: "l_cy_63", speaker: "谢明玦", text: "把院墙加高三尺。" },
          ],
          sfx: "书页翻动",
        },
      ],
      choices: [
        {
          id: "ch_s4e",
          anchorBeat: "b_s4e_1",
          narration: "案头放着两份呈报:例行监押,或是亲自盯着。",
          options: [
            { id: "opt_s4e_personal", label: "亲自监视——我要看看他半夜见谁", effects: [{ key: "trust", entity: "xiao_che", op: "add", value: 1 }], goto: "s4b_xie" },
            { id: "opt_s4e_routine", label: "例行公事——他跑不出这座城", effects: [{ key: "hearts", op: "add", value: 1 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s4b_xie",
      title: "校场试锋",
      intent: "bonus 镜(goto 专属):三十招试出他十年未放的刀。",
      beats: [
        {
          id: "b_s4be_1",
          durationMs: 5000,
          description: "@将军府 校场,雪夜。@谢明玦 把一柄木剑抛给 @萧彻",
          shotSize: "中景",
          cameraMove: "环绕",
          lighting: "校场火把,雪雾腾腾",
          dialogue: [
            { id: "l_cy_64", speaker: "谢明玦", text: "会剑么?" },
            { id: "l_cy_65", speaker: "萧彻", text: "北狄王子,弓马是必修。" },
            { id: "l_cy_66", speaker: "谢明玦", text: "那就让我看看,质子的弓马,还剩几成。" },
          ],
          sfx: "木剑破空",
        },
        {
          id: "b_s4be_2",
          durationMs: 4500,
          description: "木剑相击,雪雾腾起,@萧彻 连退三步,剑尖始终不越中线",
          shotSize: "近景",
          cameraMove: "手持",
          cameraMoveNote: "贴身跟拍剑锋,收势时骤停",
          lighting: "火把摇曳,剑影交错",
          dialogue: [{ id: "l_cy_67", speaker: "旁白", text: "三十招,她赢了半招。但她看清了——这个人十年没有放下过刀,也十年没有真正出过刀。" }],
          sfx: "木剑相击,呼吸声",
        },
      ],
      effects: [],
    },
    {
      id: "s5_xie",
      title: "猎场惊变·谢明玦",
      intent: "兄弟镜交集③(谢明玦视角):她嗅到死士,追击还是护驾。",
      beats: [
        {
          id: "b_s5e_1",
          durationMs: 5000,
          description: "@西山猎场 @谢明玦 护驾在侧,鹿群忽然四散惊奔",
          shotSize: "远景",
          cameraMove: "摇",
          lighting: "雪原刺目,旗色猎猎",
          dialogue: [{ id: "l_cy_68", speaker: "旁白", text: "猎场的鹿群忽然四散。她握弓的手紧了紧——林子里有铁锈味,是死士的味道。" }],
          sfx: "鹿群惊奔",
        },
        {
          id: "b_s5e_2",
          durationMs: 5000,
          description: "一点寒光破空,@谢明玦 旋身避过,箭簇没入雪地,泛出青黑",
          shotSize: "近景",
          cameraMove: "手持",
          cameraMoveNote: "急推接甩镜,跟箭矢轨迹",
          lighting: "雪光刺眼,箭簇青黑",
          dialogue: [{ id: "l_cy_69", speaker: "谢明玦", text: "淬了毒。声东击西——他们的目标,不止一个!" }],
          sfx: "箭矢破空,没入雪地",
        },
      ],
      choices: [
        {
          id: "ch_s5e",
          anchorBeat: "b_s5e_2",
          narration: "林中人影一闪而退。御驾在三十步外。",
          options: [
            {
              id: "opt_s5e_chase",
              label: "追!拿活口,揪出幕后的人",
              effects: [
                { key: "war", op: "add", value: 1 },
                { key: "hearts", op: "add", value: 1 },
              ],
            },
            { id: "opt_s5e_guard", label: "回防御驾——陛下不能有事", effects: [{ key: "hearts", op: "add", value: 2 }] },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s6_xie",
      title: "旧部密信",
      intent: "起兵还是待命:她的刀指向北狄,但京城先乱了。",
      beats: [
        {
          id: "b_s6e_1",
          durationMs: 5500,
          description: "@将军府 深夜,旧部副将冒雪而来,呈上边关急报",
          shotSize: "中近景",
          cameraMove: "推",
          lighting: "烛火摇曳,军报染雪",
          dialogue: [
            { id: "l_cy_70", speaker: "旁白", text: "同一夜里,两个消息一起到了:萧彻以通敌罪下天牢;雁门关外,北狄骑兵正在集结。" },
            { id: "l_cy_71", speaker: "旧部", text: "将军,三千镇北旧部,只等您一声令下。" },
          ],
          sfx: "风雪拍窗",
        },
      ],
      choices: [
        {
          id: "ch_s6e",
          anchorBeat: "b_s6e_1",
          narration: "兵符在掌心焐得发烫。这一动,就没有回头路了。",
          options: [
            { id: "opt_s6e_raise", label: "密令起兵:三千旧部,星夜入京", effects: [{ key: "war", op: "add", value: 2 }] },
            {
              id: "opt_s6e_wait",
              label: "静待朝命——谢家军的刀,不向内",
              effects: [
                { key: "trust", entity: "xiao_che", op: "add", value: 1 },
                { key: "hearts", op: "add", value: 1 },
              ],
            },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s7_xie",
      title: "兵变前夜",
      intent: "她夜探天牢,把满门清誉押给一个北狄人。",
      beats: [
        {
          id: "b_s7e_1",
          durationMs: 5500,
          description: "@天牢 五更,@谢明玦 打开牢门,把一身干净衣服丢给 @萧彻",
          shotSize: "中景",
          cameraMove: "推",
          lighting: "火把将熄,东方微白",
          dialogue: [
            { id: "l_cy_72", speaker: "谢明玦", text: "你说金殿见,我来了。给你一炷香,说服我。" },
            { id: "l_cy_73", speaker: "萧彻", text: "裴衍通敌,密信与令牌为证。将军要的北伐,只有我能给你名正言顺。" },
          ],
          sfx: "锁链开启",
        },
        {
          id: "b_s7e_2",
          durationMs: 4000,
          description: "@天牢 牢门大开,两人一前一后走入晨雾",
          shotSize: "远景",
          cameraMove: "拉",
          lighting: "晨雾灰白,人影成双",
          dialogue: [{ id: "l_cy_74", speaker: "旁白", text: "五更鼓响。她替他打开牢门,也把谢家满门的清誉,押在了这个北狄人身上。" }],
          sfx: "五更鼓,晨雾风声",
        },
      ],
      effects: [],
    },
    {
      id: "s8_xie",
      title: "金殿对峙·谢明玦",
      intent: "兄弟镜交集④(谢明玦视角,高潮):玄甲上殿,清君侧或亮军旗。",
      beats: [
        {
          id: "b_s8e_1",
          durationMs: 5000,
          description: "@金殿 殿门被撞开,@谢明玦 一身玄甲上殿,身后跟着囚衣的 @萧彻",
          shotSize: "全景",
          cameraMove: "推",
          lighting: "殿灯惨白,甲光森冷",
          dialogue: [
            { id: "l_cy_75", speaker: "裴衍", text: "谢明玦!你勾结质子,劫狱谋反!" },
            { id: "l_cy_76", speaker: "谢明玦", text: "谋的反——是相爷你的。" },
          ],
          sfx: "殿门轰然,甲叶铿锵",
        },
      ],
      choices: [
        {
          id: "ch_s8e",
          anchorBeat: "b_s8e_1",
          narration: "裴衍的私兵从殿柱后涌出。皇帝昏迷,满朝无主。",
          options: [
            {
              id: "opt_s8e_blade",
              label: "剑指裴衍:今日清君侧,愿以一身担之",
              effects: [
                { key: "war", op: "add", value: 2 },
                { key: "hearts", op: "add", value: 1 },
              ],
            },
            {
              id: "opt_s8e_banner",
              label: "亮出谢家军旗:三千旧部已在城外,相爷要赌吗",
              effects: [
                { key: "war", op: "add", value: 1 },
                { key: "trust", entity: "xiao_che", op: "add", value: 2 },
              ],
            },
          ],
        },
      ],
      effects: [],
    },
    {
      id: "s9_xie",
      title: "雁门关上",
      intent: "结局分叉点:重回埋骨之地;三个结局由变量守卫分流。",
      beats: [
        {
          id: "b_s9e_1",
          durationMs: 5500,
          description: "@雁门关 春雪初融,@谢明玦 立马关上,看着关外北狄的营帐",
          shotSize: "大远景",
          cameraMove: "升降",
          lighting: "春日将明,关城苍茫",
          dialogue: [
            { id: "l_cy_77", speaker: "旁白", text: "三个月后,谢明玦重踏雁门关。城墙上的箭痕还在,关外,是新的局。" },
            { id: "l_cy_78", speaker: "谢明玦", text: "爹,我回来了。" },
          ],
          sfx: "朔风,马嘶",
        },
        {
          id: "b_s9e_2",
          durationMs: 4000,
          description: "关上立着一块新碑,碑面空白,风吹过",
          shotSize: "特写",
          cameraMove: "固定",
          lighting: "晨光映碑",
          dialogue: [{ id: "l_cy_79", speaker: "旁白", text: "关上立了一块新碑,碑文还没有刻。刻什么——由她手里的刀,和心里的秤来定。" }],
          sfx: "风过碑面",
        },
      ],
      effects: [],
    },
    {
      id: "end_xie_dawn",
      title: "长夜烬明",
      intent: "谢明玦线真结局:北伐大胜,与新王缔盟,谢氏祠堂重开。",
      beats: [
        {
          id: "b_exed_1",
          durationMs: 6000,
          description: "@雁门关 三年后,春。会盟大典,@谢明玦 与 @萧彻 并辔过关,两军卸下兵刃",
          shotSize: "大远景",
          cameraMove: "升降",
          lighting: "春日暖阳,关城如新",
          dialogue: [
            { id: "l_cy_80", speaker: "旁白", text: "三年后,雁门会盟。北狄新王萧彻亲自为她牵马过关。谢氏祠堂重开那日,四十七块牌位前,多了一坛北狄的烈酒。" },
            { id: "l_cy_81", speaker: "谢明玦", text: "爹,仗打完了。女儿回家了。" },
          ],
          sfx: "春风,万民欢呼",
        },
      ],
      effects: [],
    },
    {
      id: "end_xie_retire",
      title: "卸甲归隐",
      intent: "谢明玦线中结局:大仇报了一半,把剩下的交给活着的人。",
      beats: [
        {
          id: "b_exer_1",
          durationMs: 6000,
          description: "@将军府 祠堂,@谢明玦 解下佩刀,埋在梅树下",
          shotSize: "中景",
          cameraMove: "固定",
          lighting: "晨光柔和,梅影婆娑",
          dialogue: [
            { id: "l_cy_82", speaker: "旁白", text: "大仇报了一半:裴衍伏诛,北狄退兵,可雁门十二城,只收回了六城。" },
            { id: "l_cy_83", speaker: "谢明玦", text: "剩下的仇,交给活下来的人吧。" },
          ],
          sfx: "泥土掩埋,晨鸟",
        },
      ],
      effects: [],
    },
    {
      id: "end_xie_martyr",
      title: "满门同殉",
      intent: "谢明玦线坏结局:孤军北伐,战死雁门,与满门牌位并列。",
      beats: [
        {
          id: "b_exem_1",
          durationMs: 6000,
          description: "@雁门关 大雪,残破的军旗立在城头,城下尸骸枕藉",
          shotSize: "大远景",
          cameraMove: "拉",
          lighting: "雪色惨白,天地皆缟",
          dialogue: [
            { id: "l_cy_84", speaker: "谢明玦", text: "谢家军——向前。" },
            { id: "l_cy_85", speaker: "旁白", text: "她等不到援军,也等不到那个人的消息。雁门关破的那日,玄甲营战至最后一人。雪落下来,盖住了第四十七块牌位之外的,第四十八块。" },
          ],
          sfx: "喊杀渐远,风雪吞没",
        },
      ],
      effects: [],
    },
  ],
});

// 构造期自检:剧本必须永远合法(不合法会在 seed 时崩,立刻暴露)
const issues = validateProject(CHANGYE_PROJECT);
if (issues.length > 0) {
  throw new Error(`changye project invalid: ${JSON.stringify(issues)}`);
}
