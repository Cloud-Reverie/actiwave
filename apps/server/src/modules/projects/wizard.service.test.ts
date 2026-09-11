import { describe, expect, it } from "vitest";
import { buildProjectSkeleton, computeLayout, stripTitleWrappers } from "./wizard.service";
import { validateProject } from "@actiwave/dsl";
import type { WizardCreateInput } from "@actiwave/api";

/** 向导 assemble 层(ADR-038):语义模板 → DSL 骨架必须零 issue 过 validateProject;
 *  真模型调用(30~90s)不入单测,LLM 输出形状由契约 zod 保证。 */

const input: WizardCreateInput = {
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

describe("wizard buildProjectSkeleton(ADR-038 assemble)", () => {
  it("语义模板 → DSL 骨架零 issue 通过 validateProject", () => {
    const skeleton = buildProjectSkeleton(input);
    const issues = validateProject(skeleton);
    expect(issues).toEqual([]);
    expect(skeleton.meta.title).toBe("雾起江城");
    expect(skeleton.storylines).toHaveLength(1);
  });

  it("主角集(ADR-039):首个 character 绑 main 线,单主角也建完整结构", () => {
    const s = buildProjectSkeleton(input);
    expect(s.selection).toEqual({ candidates: [{ character: "ent_wiz_1", storyline: "main" }] });
    // 无 character 实体的极端模板不硬造选角卡(交由主角集面板补配)
    const noChar = structuredClone(input);
    noChar.template.design.entities = input.template.design.entities.filter((e) => e.type !== "character");
    expect(buildProjectSkeleton(noChar).selection).toBeUndefined();
  });

  it("结构常数:7 个分镜(5 剧情+2 结局)、单线图、变量含 clamp 后初值", () => {
    const s = buildProjectSkeleton(input);
    expect(s.shots.map((x) => x.id)).toEqual(["s1", "s2", "s3", "s4", "s5", "end_good", "end_bad"]);
    const graph = s.storylines[0]!.graph;
    expect(graph.nodes.filter((n) => n.kind === "start")).toHaveLength(1);
    expect(graph.nodes.filter((n) => n.kind === "ending")).toHaveLength(2);
    expect(s.variables).toHaveLength(1);
    expect(s.variables[0]!.key).toBe("clue");
  });

  it("选择卡挂在 atShotIndex 镜的末拍,选项效果写变量(add)", () => {
    const s = buildProjectSkeleton(input);
    const host = s.shots[input.template.story.choice.atShotIndex]!;
    expect(host.choices).toHaveLength(1);
    const card = host.choices[0]!;
    expect(card.anchorBeat).toBe(host.beats[host.beats.length - 1]!.id);
    expect(card.options[0]!.effects[0]).toMatchObject({ key: "clue", op: "add", value: 1 });
    expect(card.options[1]!.effects[0]).toMatchObject({ value: -1 });
  });

  it("结局分流:守卫边在前、兜底边殿后(同源顺序是 DSL 硬约束)", () => {
    const graph = buildProjectSkeleton(input).storylines[0]!.graph;
    const fromS5 = graph.edges.filter((e) => e.from === "n_s5");
    expect(fromS5.map((e) => e.to)).toEqual(["n_end_good", "n_end_bad"]);
    expect(fromS5[0]!.guard).toMatchObject({ var: "clue", op: "gt", value: 0 }); // 刻度无关:>初值=净正向
    expect(fromS5[1]!.guard).toBeUndefined();
  });

  it("受控词表修正:词表外景别/运镜回落默认,词表内原样保留", () => {
    const tainted = structuredClone(input);
    tainted.template.story.shots[0]!.beats[0]!.shotSize = "超大景";
    tainted.template.story.shots[0]!.beats[0]!.cameraMove = "无人机航拍";
    const s = buildProjectSkeleton(tainted);
    expect(s.shots[0]!.beats[0]!.shotSize).toBe("中景");
    expect(s.shots[0]!.beats[0]!.cameraMove).toBe("固定");
    expect(s.shots[1]!.beats[0]!.shotSize).toBe("特写");
  });

  it("@引用失效会被 validateProject 拦截(create 端 400 兜底)", () => {
    const tainted = structuredClone(input);
    tainted.template.story.shots[0]!.beats[0]!.description = "@不存在的实体 出现在正文里";
    const issues = validateProject(buildProjectSkeleton(tainted));
    expect(issues.some((i) => i.message.includes("不存在的实体"))).toBe(true);
  });

  it("画布开箱布局:主链横排 + 双结局上下分叉,覆盖全部节点", () => {
    const s = buildProjectSkeleton(input);
    const layout = computeLayout();
    for (const n of s.storylines[0]!.graph.nodes) {
      expect(layout[n.id]).toBeDefined();
    }
    expect(layout.n_end_good!.y).toBeLessThan(layout.n_s1!.y);
    expect(layout.n_end_bad!.y).toBeGreaterThan(layout.n_s1!.y);
  });
});

describe("wizard @引用粘连纠错(线上实测:LLM 引用后无空格拼正文)", () => {
  const sticky = structuredClone(input);
  sticky.template.story.shots[0]!.beats[0]!.description = "@直播间午夜,电平表跳动,@沈雾 接起热线";
  sticky.template.story.shots[0]!.beats[0]!.dialogue = [{ speaker: "@沈雾", text: "@求救磁带里是七年前的自己" }];
  // 实体名「沈雾」存在;「沈雾儿」不存在——验证不误伤无法前缀匹配的引用仍被校验拦截

  it("正文粘连:@实体名+正文 → @实体名 + 空格,正文保留且校验通过", () => {
    const s = buildProjectSkeleton(sticky);
    const b = s.shots[0]!.beats[0]!;
    expect(b.description).toContain("@直播间 午夜,电平表跳动");
    expect(validateProject(s)).toEqual([]);
  });

  it("speaker 带 @:归一为纯实体名;对白内粘连同样修正", () => {
    const s = buildProjectSkeleton(sticky);
    const d = s.shots[0]!.beats[0]!.dialogue[0]!;
    expect(d.speaker).toBe("沈雾");
    expect(d.text).toContain("@求救磁带 里是七年前的自己");
  });

  it("最长前缀:实体名互为前缀时取最长(命中更具体的那个)", () => {
    const twin = structuredClone(input);
    twin.template.design.entities[0]!.name = "沈雾";
    twin.template.design.entities.push({ type: "character", name: "沈", profile: "另一位。", visualPrompt: "测试" });
    twin.template.design.entities = twin.template.design.entities.slice(0, 6);
    const t = structuredClone(twin);
    t.template.story.shots[1]!.beats[0]!.description = "@沈雾翻出磁带";
    const s = buildProjectSkeleton(t);
    expect(s.shots[1]!.beats[0]!.description).toContain("@沈雾 翻出磁带");
  });

  it("无法前缀匹配的引用不硬纠,仍由校验拦截(create 400 兜底语义不变)", () => {
    const bad = structuredClone(input);
    bad.template.story.shots[0]!.beats[0]!.description = "@完全无关的名字出现";
    const issues = validateProject(buildProjectSkeleton(bad));
    expect(issues.some((i) => i.message.includes("完全无关"))).toBe(true);
  });
});

describe("stripTitleWrappers 标题剥包裹符(线上实测:AI 建议带《》)", () => {
  it("剥书名号/引号对,内部同名保留", () => {
    expect(stripTitleWrappers("《云深未央》")).toBe("云深未央");
    expect(stripTitleWrappers("「长安灯影」")).toBe("长安灯影");
    expect(stripTitleWrappers("  雨停之前 ")).toBe("雨停之前");
    expect(stripTitleWrappers("云深《未央》录")).toBe("云深《未央》录"); // 只剥首尾包裹
  });

  it("create 入参带书名号:落库标题已剥", () => {
    const tainted = structuredClone(input);
    tainted.title = "《雾起江城》";
    const s = buildProjectSkeleton({ ...tainted, title: stripTitleWrappers(tainted.title) });
    expect(s.meta.title).toBe("雾起江城");
  });
});
