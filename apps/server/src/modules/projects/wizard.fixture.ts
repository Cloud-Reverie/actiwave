import type { WizardCreateInput } from "@actiwave/api";

/** 向导生成好、等着落库的一份模板(单测与接口测试共用) */
export const wizardInput: WizardCreateInput = {
  title: "雾起江城",
  template: {
    design: {
      premise: "江城连日大雾,电台深夜的求救电话打进直播间。",
      stylePrompt: "水墨氤氲,青灰冷调",
      synopsis: "一通打进直播间的求救电话,把主持人拖进七年前的旧案。",
      entities: [
        { type: "character", name: "沈雾", profile: "深夜电台主持人,声音冷静,心里压着旧案。", visualPrompt: "三十岁女子,短发,深灰毛衣,坐在话筒前" },
        { type: "character", name: "老陈", profile: "退休刑警,嗓音沙哑,不肯放手。", visualPrompt: "六十岁男子,花白寸头,旧夹克" },
        { type: "scene", name: "直播间", profile: "午夜电台直播间,只有一盏台灯和闪着的电平表。", visualPrompt: "深夜电台直播间,一盏台灯,青灰冷调" },
        { type: "item", name: "求救磁带", profile: "一盘七年前录取音的磁带,标签褪色。", visualPrompt: "一盘旧磁带,褪色手写标签" },
      ],
      variable: { key: "clue", name: "线索", initial: 0, min: -5, max: 5 },
    },
    story: {
      shots: [
        {
          title: "深夜来电",
          intent: "钩子:求救电话打进直播间",
          beats: [
            { description: "@直播间 午夜,电平表跳动,@沈雾 接起热线,听筒里只有雾笛声。", shotSize: "中景", cameraMove: "推", dialogue: [{ speaker: "旁白", text: "凌晨一点,雾把江城包住了。" }] },
          ],
        },
        { title: "旧磁带", beats: [{ description: "@沈雾 翻出 @求救磁带,磁带里是七年前的自己。", shotSize: "特写", dialogue: [] }] },
        { title: "追踪", beats: [{ description: "@老陈 带着线索穿过雾巷。", shotSize: "全景", dialogue: [] }] },
        { title: "对峙", beats: [{ description: "@沈雾 与 @老陈 在天台对峙,雾在脚下翻涌。", shotSize: "中景", dialogue: [] }] },
        { title: "雾散", beats: [{ description: "@直播间 天亮,雾散,热线再度响起。", shotSize: "远景", dialogue: [] }] },
      ],
      choice: {
        atShotIndex: 1,
        narration: "磁带只有半面。先听哪一段?",
        options: [
          { label: "听七年前那段——旧案重演", effect: 1 },
          { label: "听昨夜那段——置身事外", effect: -1 },
        ],
      },
      endings: [
        { tone: "good", title: "雾散见月", beats: [{ description: "@沈雾 读出真相,江城的雾第一次散尽。", shotSize: "远景", dialogue: [] }] },
        { tone: "bad", title: "雾锁江城", beats: [{ description: "@直播间 热线永远占线,雾再没散过。", shotSize: "中景", dialogue: [] }] },
      ],
    },
  },
};
