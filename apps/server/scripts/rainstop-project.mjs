/**
 * 完整剧本《雨停之前》——现代都市温情短篇(ADR-028 结构,DSL v1)。
 * 双主角双线:失业大提琴手江声(line_jiang)× 急诊实习医生沈可(line_shen)。
 * - 结构:每线 = 通用场景(灯火便利店,双线共享同一镜)→ 独立场景(末班地铁站/医院天台,带选择卡)→ 2 结局
 * - 双实体变量:courage(江声)/courage(沈可),独立场景选择 ±1,结局 guard 分叉
 * - 体量:7 分镜(1 共享 + 2 独立 + 4 结局)/ 12 拍 / 7 实体卡(3 人物 + 3 场景 + 1 道具)
 * 拍平分镜表(ADR-018):每拍一行,资产引用走 @(实体名)。
 */
import { Project, SCHEMA_VERSION, validateProject } from "@actiwave/dsl";

export const RAINSTOP_PROJECT = Project.parse({
  schemaVersion: SCHEMA_VERSION,
  meta: {
    title: "雨停之前",
    author: "凌波演示",
    synopsis:
      "失业的大提琴手 × 急诊科的实习医生。同一个台风夜,同一家亮着灯的便利店——两个人都在等雨停,等的东西却不一样。双线叙事、两次抉择、四个结局:有些城市留不住人,有些天亮要靠勇气。",
    tags: ["现代", "都市", "温情", "双线", "demo"],
  },
  premise:
    "南方海边城市澜城,台风季。城南老街有一家开了二十年的「灯火便利店」,店主老周话少,关东煮的汤底熬得久,店里那台老收音机深夜只放一个频道——「雨夜点歌台」。这条街拆了一半,这盏灯还亮着;这座城市收留过很多来不及说再见的人。基调:湿冷里透着暖黄,写实、克制、生活流;霓虹、雨幕、玻璃上的雾气是核心意象。禁忌:不出现任何超自然力量;所有转折都必须落在普通人的选择上。",
  style: { prompt: "现代都市写实风格,雨夜霓虹,便利店暖黄灯光与冷蓝雨幕对比,湿润质感,浅景深,电影感构图" },
  variables: [
    { key: "courage", entity: "jiang_sheng", type: "number", initial: 0, min: -2, max: 2, description: "江声留下的勇气:正=为这座城市再赌一次,负=离开" },
    { key: "courage", entity: "shen_ke", type: "number", initial: 0, min: -2, max: 2, description: "沈可说真话的勇气:正=写下真相,负=保持沉默" },
  ],
  selection: {
    prompt: "台风「白鹭」过境的深夜。灯火便利店的关东煮还冒着热气——选择你的视角——",
    candidates: [
      {
        character: "jiang_sheng",
        intro: "江声,27 岁,失业的大提琴手。琴盒里装着乐器、两张催缴单和一张末班地铁的时刻表。",
        storyline: "line_jiang",
      },
      {
        character: "shen_ke",
        intro: "沈可,25 岁,急诊科实习医生。白大褂口袋里有一枚没送出去的旧怀表,和一栏没写完的抢救记录。",
        storyline: "line_shen",
      },
    ],
  },
  codex: [
    {
      id: "jiang_sheng",
      type: "character",
      name: "江声",
      profile:
        "江声,27 岁,大提琴手。乐团解散后失业四个月,靠琴行代课和婚礼商演糊口,房租拖了两个月。性格温和执拗,不善言辞,所有的表达都在琴弓上。口头禅:「再拉最后一遍。」目标:搭末班地铁去省城投奔同学,离开澜城——除非这座城给他一个留下的理由。",
      visual: {
        prompt: "现代青年男子,27 岁,微卷黑发,灰色连帽卫衣外披深色风衣,背一把大提琴琴盒,眼里有倦意",
        slots: [
          { slot: "portrait", asset: { assetId: "ast_rs_jiang_portrait" }, prompt: "头像特写,雨水顺着发梢滴落,眼神疲惫而干净" },
          { slot: "full_front", asset: { assetId: "ast_rs_jiang_front" }, prompt: "正面全身,背着大提琴琴盒站在雨夜街头,便利店暖光在身后" },
        ],
      },
      audio: { voice: "低而缓,尾音轻,像怕吵醒谁" },
    },
    {
      id: "shen_ke",
      type: "character",
      name: "沈可",
      profile:
        "沈可,25 岁,市一院急诊科规培第二年的实习医生。今晚经历了第一次独立值守下的抢救失败——一位老人在凌晨离世,临终前把一枚旧怀表塞给她,托她转交给十年没来往的女儿。性格要强、心软,习惯把「没事」当口头禅。目标:写完抢救记录上空着的那一栏——或者,永远不写。",
      visual: {
        prompt: "现代年轻女子,25 岁,黑发低马尾,洗手衣外披雨衣,眼下淡淡疲惫,白大褂口袋里揣着一枚旧怀表",
        slots: [
          { slot: "portrait", asset: { assetId: "ast_rs_shen_portrait" }, prompt: "头像特写,白大褂领口,眼神倔强含着没落下的泪" },
          { slot: "full_front", asset: { assetId: "ast_rs_shen_front" }, prompt: "正面全身,天台夜风中攥着病历夹,雨衣搭在肩上" },
        ],
      },
      audio: { voice: "语速快而轻,报病情时冷静,独处时发颤" },
    },
    {
      id: "lao_zhou",
      type: "character",
      name: "老周",
      profile:
        "老周,58 岁,灯火便利店店主。这条街拆了一半,他的店还亮着。话少,关东煮的汤底二十年没换过,深夜会把收音机调到「雨夜点歌台」。看人极准,从不多问。口头禅:「雨总会停。」",
      visual: {
        prompt: "清瘦的中年男子,58 岁,灰白短发,深色围裙,站在便利店柜台后擦拭关东煮玻璃格",
        slots: [{ slot: "portrait", asset: { assetId: "ast_rs_zhou_portrait" }, prompt: "头像特写,暖光下的侧脸,眼角皱纹,平静" }],
      },
      audio: { voice: "沙哑,慢,像收音机深夜频道的男声" },
    },
    {
      id: "sc_store",
      type: "scene",
      name: "灯火便利店",
      profile: "城南老街唯一的 24 小时便利店,台风夜也亮着。玻璃门上贴着褪色的台风预警,门口伞桶里插满无人认领的伞。关东煮的雾气、老收音机、窗外大雨——雨夜里睡不着的人,都从这里路过。",
      visual: {
        prompt: "雨夜便利店外景,暖黄灯光从玻璃门透出,招牌在雨幕中微微反光,空无一人的老街",
        slots: [{ slot: "establishing", asset: { assetId: "ast_rs_store" }, prompt: "便利店全景,雨夜街道纵深,暖光与冷蓝夜色对比" }],
      },
      audio: { ambience: "雨打遮阳棚,收音机沙沙的点歌节目,关东煮咕嘟声" },
    },
    {
      id: "sc_metro",
      type: "scene",
      name: "末班地铁站",
      profile: "澜城地铁 2 号线末班车站台,始发于 23:47。台风夜几乎没有乘客,灯管白得晃眼,风从隧道口灌进来。对江声来说,这是离开澜城的最后一班船。",
      visual: {
        prompt: "深夜地铁站台,空旷,白色灯管,列车进站灯光从隧道口涌出,风掀起地面纸屑",
        slots: [{ slot: "establishing", asset: { assetId: "ast_rs_metro" }, prompt: "站台纵深,列车进站,一个背琴盒的身影站在黄线外" }],
      },
      audio: { ambience: "隧道风,进站提示音,雨声隔着出入口" },
    },
    {
      id: "sc_roof",
      type: "scene",
      name: "医院天台",
      profile: "市一院住院楼天台,晾着值班室的床单。雨小的时候能看见半个澜城的灯火。急诊科的人只有在这里,才敢松开一口气。",
      visual: {
        prompt: "医院天台夜色,湿漉漉的水泥地倒映城市灯火,雨雾中的城市天际线,栏杆上搭着白大褂",
        slots: [{ slot: "establishing", asset: { assetId: "ast_rs_roof" }, prompt: "天台全景,雨雾城市灯火,一个白大褂身影立在栏杆前" }],
      },
      audio: { ambience: "雨声渐小,远处救护车,风" },
    },
    {
      id: "it_watch",
      type: "item",
      name: "旧怀表",
      profile: "一枚黄铜旧怀表,表盖内侧刻着「给小雨」。凌晨离世的老人塞给沈可的遗物,托她转交给十年没来往的女儿。表针停在 3:47——老人离世的时间。",
      visual: {
        prompt: "黄铜旧怀表,表盖半开,链子盘绕,表盘指针停在 3 点 47 分,放在白色病历纸上",
        slots: [{ slot: "main", asset: { assetId: "ast_rs_watch" }, prompt: "怀表特写,黄铜质感,暖光,指针停在 3:47" }],
      },
    },
  ],
  storylines: [
    {
      id: "line_jiang",
      title: "江声线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_store", kind: "shot", shot: "s_store" },
          { id: "n_metro", kind: "shot", shot: "s_metro" },
          { id: "n_stay", kind: "ending", shot: "end_jiang_stay" },
          { id: "n_leave", kind: "ending", shot: "end_jiang_leave" },
        ],
        edges: [
          { from: "n_start", to: "n_store" },
          { from: "n_store", to: "n_metro" },
          { from: "n_metro", to: "n_stay", guard: { var: "courage", entity: "jiang_sheng", op: "gte", value: 1 }, label: "留下" },
          { from: "n_metro", to: "n_leave", label: "离开" },
        ],
      },
    },
    {
      id: "line_shen",
      title: "沈可线",
      graph: {
        nodes: [
          { id: "n_start", kind: "start" },
          { id: "n_store", kind: "shot", shot: "s_store" },
          { id: "n_roof", kind: "shot", shot: "s_roof" },
          { id: "n_dawn", kind: "ending", shot: "end_shen_dawn" },
          { id: "n_quit", kind: "ending", shot: "end_shen_quit" },
        ],
        edges: [
          { from: "n_start", to: "n_store" },
          { from: "n_store", to: "n_roof" },
          { from: "n_roof", to: "n_dawn", guard: { var: "courage", entity: "shen_ke", op: "gte", value: 1 }, label: "写下真相" },
          { from: "n_roof", to: "n_quit", label: "保持沉默" },
        ],
      },
    },
  ],
  shots: [
    // ---------- 通用场景(双线共享同一镜,POV 无关,无 choices/effects) ----------
    {
      id: "s_store",
      title: "灯火便利店",
      intent: "双线共同起点:台风夜的便利店,两个等雨停的人在同一盏灯下短暂交汇。",
      beats: [
        {
          id: "b_sto_1",
          durationMs: 5500,
          description: "@灯火便利店 台风夜,空无一人的老街,雨幕里一块暖黄的灯光;玻璃门上的台风预警贴纸被风掀起一角",
          shotSize: "大远景",
          cameraMove: "固定",
          lighting: "店内暖黄与冷蓝雨夜对切,雨丝逆光",
          dialogue: [
            { id: "l_rs_1", speaker: "旁白", text: "台风「白鹭」过境的深夜,城南老街只剩一盏灯还亮着。灯火便利店,开了二十年,台风夜也不打烊。" },
          ],
          sfx: "大雨,风撼卷帘门,远处广告牌呻吟",
        },
        {
          id: "b_sto_2",
          durationMs: 5500,
          description: "店内,@老周 在关东煮的雾气后擦玻璃格;门口伞桶插满无人认领的伞,@江声 拎着啤酒和琴盒进门,风铃作响",
          shotSize: "中景",
          cameraMove: "推",
          lighting: "冷柜蓝光与煮锅暖雾交叠",
          dialogue: [
            { id: "l_rs_2", speaker: "老周", text: "台风夜,关东煮半价。" },
            { id: "l_rs_3", speaker: "江声", text: "……那就来一碗。" },
          ],
          sfx: "风铃,关东煮咕嘟,雨声隔着玻璃",
        },
        {
          id: "b_sto_3",
          durationMs: 5500,
          description: "窗边,@沈可 的白大褂还没换,雨衣搭在凳背上,面前一碗没动的热汤;老收音机放着「雨夜点歌台」,店里没有人说话",
          shotSize: "中近景",
          cameraMove: "移",
          lighting: "收音机指示灯的微红,窗外雨幕流动",
          dialogue: [
            { id: "l_rs_4", speaker: "旁白", text: "凌晨两点,店里坐着三个睡不着的人:一个要走的,一个不敢睡的,和一个二十年没关过灯的。" },
          ],
          sfx: "收音机电流声,雨声,汤面热气声",
        },
      ],
      choices: [],
      effects: [],
    },
    // ---------- 江声线独立场景(带选择卡) ----------
    {
      id: "s_metro",
      title: "末班车",
      intent: "江声线的抉择:末班车只停三十秒,走,还是留。",
      beats: [
        {
          id: "b_met_1",
          durationMs: 5500,
          description: "@末班地铁站 空旷站台,白色灯管嗡嗡作响,@江声 抱着琴盒站在黄线外,脚边放着便利店的塑料袋",
          shotSize: "全景",
          cameraMove: "推",
          lighting: "冷白灯管,隧道口深黑",
          dialogue: [
            { id: "l_rs_5", speaker: "旁白", text: "23:47,开往省城的末班车。琴盒的背带磨破了他的肩——这座城市欠他的,和他欠这座城市的,好像刚好抵消。" },
          ],
          sfx: "灯管电流声,隧道深处的风",
        },
        {
          id: "b_met_2",
          durationMs: 5000,
          description: "列车进站,车灯从隧道口涌出,风掀起 @江声 的衣角;车门「叮」一声滑开,提示音响起",
          shotSize: "中近景",
          cameraMove: "手持",
          cameraMoveNote: "跟车灯方向轻晃,落在他按住琴盒提手的手上",
          lighting: "车灯暖白扫过脸,明暗交替",
          dialogue: [
            { id: "l_rs_6", speaker: "车站广播", text: "开往省城方向的末班车即将发车,请旅客尽快上车。" },
            { id: "l_rs_7", speaker: "旁白", text: "三十秒。他想起便利店那碗没喝完的汤,和老周说的——雨总会停。" },
          ],
          sfx: "进站风压,车门提示音,雨声从出入口灌进来",
        },
      ],
      choices: [
        {
          id: "ch_metro",
          anchorBeat: "b_met_2",
          narration: "末班车只停三十秒。车门开着,琴盒很重。走,还是留?",
          options: [
            {
              id: "opt_met_stay",
              label: "留下来——雨停之后,回便利店门口,为这座城市拉最后一场琴",
              effects: [{ key: "courage", entity: "jiang_sheng", op: "add", value: 1 }],
            },
            {
              id: "opt_met_leave",
              label: "上车——这座城市,没有什么值得留下的了",
              effects: [{ key: "courage", entity: "jiang_sheng", op: "add", value: -1 }],
            },
          ],
        },
      ],
      effects: [],
    },
    // ---------- 沈可线独立场景(带选择卡) ----------
    {
      id: "s_roof",
      title: "天台",
      intent: "沈可线的抉择:抢救记录上空着的那一栏,写下真相,还是让夜班就这么过去。",
      beats: [
        {
          id: "b_roof_1",
          durationMs: 5500,
          description: "@医院天台 雨小了,@沈可 攥着病历夹站在栏杆前,白大褂被风吹得贴在身上,半个澜城的灯火在雨雾里明明灭灭",
          shotSize: "全景",
          cameraMove: "推",
          lighting: "城市灯火冷调,天台一盏顶灯",
          dialogue: [
            { id: "l_rs_8", speaker: "旁白", text: "凌晨三点,抢救室的灯灭了一盏。三床的老人走了。临终前,他把一枚怀表塞进她手心:帮我交给我女儿,她叫小雨。" },
          ],
          sfx: "雨声渐小,远处救护车由近及远",
        },
        {
          id: "b_roof_2",
          durationMs: 5000,
          description: "病历夹摊开在 @沈可 手里,「抢救经过」一栏空白;笔尖悬着,@旧怀表 在白大褂口袋里硌着她的手",
          shotSize: "特写",
          cameraMove: "固定",
          lighting: "天台灯下,纸面惨白",
          dialogue: [
            { id: "l_rs_9", speaker: "沈可", text: "如果当时……先推肾上腺素,是不是就不一样。" },
            { id: "l_rs_10", speaker: "旁白", text: "带教老师说过:写下去,是医生的职责;不写,也不会有人知道。可她自己知道。" },
          ],
          sfx: "笔帽按开的轻响,风",
        },
      ],
      choices: [
        {
          id: "ch_roof",
          anchorBeat: "b_roof_2",
          narration: "笔尖悬在「抢救经过」一栏上。写下那七分钟,还是让这个夜班就这么过去?",
          options: [
            {
              id: "opt_roof_write",
              label: "如实写下去——哪怕停诊,哪怕道歉",
              effects: [{ key: "courage", entity: "shen_ke", op: "add", value: 1 }],
            },
            {
              id: "opt_roof_close",
              label: "合上病历夹——就当什么都没发生",
              effects: [{ key: "courage", entity: "shen_ke", op: "add", value: -1 }],
            },
          ],
        },
      ],
      effects: [],
    },
    // ---------- 江声线结局 ----------
    {
      id: "end_jiang_stay",
      title: "返场",
      intent: "江声线好结局:留下,雨停后在便利店门口拉了一场琴。",
      beats: [
        {
          id: "b_ejs_1",
          durationMs: 6000,
          description: "@灯火便利店 清晨,雨停了,积水倒映晨光;@江声 在店门口屋檐下架起大提琴,琴盒敞开摆在脚边,@老周 搬出一箱矿泉水当凳子",
          shotSize: "全景",
          cameraMove: "摇",
          lighting: "雨后清晨柔光,水洼反光",
          dialogue: [
            { id: "l_rs_11", speaker: "老周", text: "雨停了。" },
            { id: "l_rs_12", speaker: "江声", text: "嗯。再拉最后一遍——这一遍,不算最后。" },
          ],
          sfx: "大提琴声,清晨鸟鸣,公交进站",
        },
        {
          id: "b_ejs_2",
          durationMs: 4500,
          description: "街口,@沈可 下了夜班经过,停住脚步;收音机里「雨夜点歌台」的主持人念出一条点歌:送给所有等雨停的人",
          shotSize: "中景",
          cameraMove: "推",
          lighting: "晨光穿过水汽",
          dialogue: [
            { id: "l_rs_13", speaker: "旁白", text: "没有掌声,只有早班公交和店里那只猫。但这是他来澜城五年,第一次觉得自己属于这里。三个月后,便利店门口多了一张手写的演出海报——每周日清晨,雨或晴。" },
          ],
          sfx: "琴声与收音机混在一起,晨风",
        },
      ],
      effects: [],
    },
    {
      id: "end_jiang_leave",
      title: "末班车",
      intent: "江声线怅然结局:离开,多年后成了录音棚乐手,旧地已非。",
      beats: [
        {
          id: "b_ejl_1",
          durationMs: 6000,
          description: "地铁车厢内,@江声 抱着琴盒靠窗坐下,城市灯火在车窗上流成一片;他手心还留着便利店塑料袋的勒痕",
          shotSize: "中景",
          cameraMove: "固定",
          lighting: "隧道灯扫过脸,明明灭灭",
          dialogue: [
            { id: "l_rs_14", speaker: "旁白", text: "列车驶出澜城的时候,雨还没停。三年后,他在省城的录音棚里有了自己的谱架和一把好琴——只是再没在清晨拉过琴。" },
          ],
          sfx: "车轮与轨道,隧道风",
        },
        {
          id: "b_ejl_2",
          durationMs: 4000,
          description: "三年后,省城录音棚,@江声 拿着手机打电话点歌;同一时刻,@灯火便利店 的旧招牌被摘下,玻璃门上贴着「旺铺招租」",
          shotSize: "中近景",
          cameraMove: "固定",
          lighting: "录音棚暖光与老街冷清对切",
          dialogue: [
            { id: "l_rs_15", speaker: "江声", text: "帮我点一首歌,送给一家便利店。……它叫灯火。" },
          ],
          sfx: "电话忙音,招牌落地的闷响",
        },
      ],
      effects: [],
    },
    // ---------- 沈可线结局 ----------
    {
      id: "end_shen_dawn",
      title: "天亮以后",
      intent: "沈可线好结局:写下真相,停诊一周,收到家属修好的怀表。",
      beats: [
        {
          id: "b_esd_1",
          durationMs: 6000,
          description: "晨光里的值班室,@沈可 把写满字的病历夹放进待审栏;晨会会议室的门开着,带教老师朝她点头",
          shotSize: "中景",
          cameraMove: "推",
          lighting: "清晨第一缕阳光斜进走廊",
          dialogue: [
            { id: "l_rs_16", speaker: "旁白", text: "她写到了凌晨五点,一个字都没有省。停诊一周,全科会上她念完了那七分钟。没有人鼓掌,也没有人指责。" },
          ],
          sfx: "医院晨间广播,走廊脚步声",
        },
        {
          id: "b_esd_2",
          durationMs: 4500,
          description: "一周后,门诊大厅,一位年轻女子把修好的 @旧怀表 递还到 @沈可 手里,表针已经重新走动;两人在晨光里互相鞠躬",
          shotSize: "中近景",
          cameraMove: "固定",
          lighting: "大厅天光,尘埃浮金",
          dialogue: [
            { id: "l_rs_17", speaker: "旁白", text: "家属说:谢谢你说实话——这是我爸教我的最后一件事。怀表修好了,这一次,它继续走。" },
          ],
          sfx: "挂钟走针,大厅人声渐起",
        },
      ],
      effects: [],
    },
    {
      id: "end_shen_quit",
      title: "白大褂",
      intent: "沈可线怅然结局:合上记录,三个月后辞职,怀表永远停在 3:47。",
      beats: [
        {
          id: "b_esq_1",
          durationMs: 6000,
          description: "三个月后,医院更衣室,@沈可 把洗好的白大褂叠成方块放进储物柜最上层;柜子深处,@旧怀表 用手帕包着,表针依然停在 3:47",
          shotSize: "中景",
          cameraMove: "推",
          lighting: "更衣室顶灯冷白",
          dialogue: [
            { id: "l_rs_18", speaker: "旁白", text: "那一栏空白后来由上级补了签名。规培结业那天她递了辞职信,理由栏写着:个人原因。只有她自己知道,那个夜里笔尖悬了多久。" },
          ],
          sfx: "柜门合上,走廊广播模糊",
        },
        {
          id: "b_esq_2",
          durationMs: 4000,
          description: "傍晚,@灯火便利店 门口,@沈可 把一封被雨打湿过的信投进邮筒——收件人:小雨;信没有署名",
          shotSize: "中远景",
          cameraMove: "固定",
          lighting: "黄昏路灯初亮",
          dialogue: [
            { id: "l_rs_19", speaker: "旁白", text: "怀表留在了柜子里。信里只装着一张便利店的收据,和一句话:对不起,还有——雨总会停的。" },
          ],
          sfx: "信纸入筒,晚风",
        },
      ],
      effects: [],
    },
  ],
});

// 构造期自检:剧本必须永远合法(不合法会在 seed 时崩,立刻暴露)
const issues = validateProject(RAINSTOP_PROJECT);
if (issues.length > 0) {
  throw new Error(`rainstop project invalid: ${JSON.stringify(issues)}`);
}
