import { describe, expect, it } from "vitest";
import {
  Project,
  Beat,
  SCHEMA_VERSION,
  collectConditionVars,
  ensureEdgeOrder,
  normalizeProjectDoc,
  projectWarnings,
  validateGraph,
  validateProject,
  validateShotChoices,
  choiceWarnings,
  validateVariables,
  Shot,
  EntityCard,
  characterRefOf,
  reachableShots,
  validateChapters,
  validateCondition,
  chapterCoverageIssues,
  chapterWarnings,
  Chapter,
  MAX_CHAPTERS,
  type Project as ProjectT,
} from "./index";

/** 最小合法项目:单剧情线 start→shot→ending,hp 变量驱动分叉 */
function validProject(): ProjectT {
  return Project.parse({
    schemaVersion: SCHEMA_VERSION,
    meta: { title: "测试之作", tags: [] },
    premise: "民国上海,悬疑基调。",
    style: { prompt: "水彩手绘,暖色调" },
    variables: [
      { key: "hp", type: "number", initial: 100, min: 0, max: 100 },
      { key: "affinity", type: "number", initial: 0 },
      { key: "sawClue", type: "boolean", initial: false },
    ],
    codex: [
      {
        id: "hero",
        type: "character",
        name: "主角",
        profile: "谨慎的侦探,说话简短。",
        visual: { prompt: "青年男性,风衣", slots: [{ slot: "front", asset: { assetId: "ast_hero_1" } }] },
      },
      {
        id: "office",
        type: "scene",
        name: "事务所",
        visual: { prompt: "老式办公室,木质书桌", slots: [] },
      },
    ],
    storylines: [
      {
        id: "main",
        title: "主线",
        graph: {
          nodes: [
            { id: "n_start", kind: "start" },
            { id: "n_s1", kind: "shot", shot: "s1" },
            { id: "n_good", kind: "ending", shot: "s_end_good" },
            { id: "n_bad", kind: "ending", shot: "s_end_bad" },
          ],
          edges: [
            { from: "n_start", to: "n_s1" },
            { from: "n_s1", to: "n_good", guard: { all: [{ var: "hp", op: "gte", value: 20 }, { var: "sawClue", op: "eq", value: true }] } },
            { from: "n_s1", to: "n_bad", label: "兜底" },
          ],
        },
      },
    ],
    shots: [
      {
        id: "s1",
        title: "开场",
        intent: "建立世界观,主角接到委托。",
        beats: [
          {
            id: "b_s1_1",
            durationMs: 4000,
            description: "@office 外滩晨雾,@主角 接到委托信",
            shotSize: "中景",
            cameraMove: "推",
            lighting: "晨光斜照",
            dialogue: [{ id: "line_t1", speaker: "主角", text: "这案子,接了。" }],
            sfx: "远处汽笛",
          },
          { id: "b_s1_2", durationMs: 2000, description: "@主角 沉思", shotSize: "特写", cameraMove: "固定" },
        ],
        effects: [{ key: "affinity", op: "add", value: 5 }],
      },
      {
        id: "s_end_good",
        title: "真相大白",
        intent: "好结局:晨光落地。",
        beats: [{ id: "b_eg", durationMs: 3000, description: "@主角 推开事务所的门,晨光散尽雾气。", shotSize: "全景", cameraMove: "固定", lighting: "晨光", dialogue: [{ id: "line_t2", speaker: "旁白", text: "雾散了。" }], sfx: "" }],
        effects: [],
      },
      {
        id: "s_end_bad",
        title: "遗憾离场",
        intent: "坏结局:人没入雾中。",
        beats: [{ id: "b_eb", durationMs: 3000, description: "@主角 的背影消失在雾巷深处。", shotSize: "远景", cameraMove: "拉", lighting: "", dialogue: [], sfx: "" }],
        effects: [],
      },
    ],
  }) as ProjectT;
}

/** 多视角项目(ADR-028):选角卡 + 双剧情线 + 镜象共享镜(s_open)+ 实体变量(gu.trust) */
function multiPerspectiveProject(): ProjectT {
  const shot = (id: string, desc: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: id,
    intent: "",
    beats: [{ id: `b_${id}`, durationMs: 2000, description: desc, shotSize: "中景", cameraMove: "固定" }],
    effects: [],
    ...extra,
  });
  return Project.parse({
    schemaVersion: SCHEMA_VERSION,
    meta: { title: "双视角", tags: [] },
    premise: "",
    style: { prompt: "水彩" },
    variables: [
      { key: "hp", type: "number", initial: 100 },
      { key: "trust", entity: "gu", type: "number", initial: 0 },
    ],
    codex: [
      { id: "shen", type: "character", name: "沈砚", profile: "侦探。", visual: { prompt: "a", slots: [] } },
      { id: "gu", type: "character", name: "顾晚秋", profile: "歌女。", visual: { prompt: "b", slots: [] } },
      { id: "alley", type: "scene", name: "雾巷", visual: { prompt: "c", slots: [] } },
    ],
    selection: {
      prompt: "选择你的视角",
      candidates: [
        { character: "shen", storyline: "line_shen" },
        { character: "gu", storyline: "line_gu" },
      ],
    },
    storylines: [
      {
        id: "line_shen",
        title: "沈砚线",
        graph: {
          nodes: [
            { id: "st", kind: "start" },
            { id: "n_open", kind: "shot", shot: "s_open" },
            { id: "n_a", kind: "shot", shot: "s2a" },
            { id: "n_ea", kind: "ending", shot: "s_end" },
          ],
          edges: [
            { from: "st", to: "n_open" },
            { from: "n_open", to: "n_a", guard: { var: "trust", entity: "gu", op: "gte", value: 1 } },
            { from: "n_open", to: "n_a", label: "兜底" },
            { from: "n_a", to: "n_ea" },
          ],
        },
      },
      {
        id: "line_gu",
        title: "顾晚秋线",
        graph: {
          nodes: [
            { id: "st", kind: "start" },
            { id: "n_open", kind: "shot", shot: "s_open" },
            { id: "n_b", kind: "shot", shot: "s2b" },
            { id: "n_eb", kind: "ending", shot: "s_end" },
          ],
          edges: [
            { from: "st", to: "n_open" },
            { from: "n_open", to: "n_b" },
            { from: "n_b", to: "n_eb" },
          ],
        },
      },
    ],
    shots: [
      shot("s_open", "@雾巷 深处传来脚步声。"), // 镜象:两线共享,POV 无关
      { ...shot("s2a", "@沈砚 查看怀表。"), effects: [{ key: "trust", entity: "gu", op: "add", value: 1 }] },
      shot("s2b", "@顾晚秋 回首。"),
      shot("s_end", "雾散了。"),
    ],
  }) as ProjectT;
}

describe("dsl schema v1", () => {
  it("最小合法项目:parse + validate 全通过", () => {
    const p = validProject();
    expect(validateProject(p)).toEqual([]);
  });

  it("人名题卡(ADR-063 C6):人物通过;不在设定集或不是人物 → 报错;头衔超过 20 字 → schema 拒绝", () => {
    const p = validProject();
    const beat = p.shots[0]!.beats[0]!;
    beat.card = { entity: "hero", title: "新任巡捕房探长" };
    expect(validateProject(p)).toEqual([]);
    beat.card = { entity: "office" };
    expect(validateProject(p).map((i) => i.message).join()).toContain("人名题卡只能用人物");
    beat.card = { entity: "ghost" };
    expect(validateProject(p).map((i) => i.message).join()).toContain("不在设定集中");
    expect(() => Beat.parse({ card: { entity: "hero", title: "长".repeat(21) } })).toThrow();
  });

  it("回响(ADR-063 C7):人物说的通过;不在设定集或不是人物 → 报错;超过 3 条或 120 字 → schema 拒绝", () => {
    const p = validProject();
    const shot = p.shots[0]!;
    shot.echoes = [{ speaker: "hero", text: "那一夜我没有回头。" }];
    expect(validateProject(p)).toEqual([]);
    shot.echoes = [{ speaker: "office", text: "……" }];
    expect(validateProject(p).map((i) => i.message).join()).toContain("回响只能由人物来说");
    shot.echoes = [{ speaker: "ghost", text: "……" }];
    expect(validateProject(p).map((i) => i.message).join()).toContain("不在设定集中");
    shot.echoes = [{ speaker: "hero", text: "我在 @nobody 那里" }];
    expect(validateProject(p).map((i) => i.message).join()).toContain("@\"nobody\"");
    const { echoes: _drop, ...base } = shot;
    const echo = { speaker: "hero", text: "嗯" };
    expect(() => Shot.parse({ ...base, echoes: [echo, echo, echo, echo] })).toThrow();
    expect(() => Shot.parse({ ...base, echoes: [{ speaker: "hero", text: "长".repeat(121) }] })).toThrow();
    expect(() => Shot.parse({ ...base, echoes: [] })).toThrow();
  });

  it("schemaVersion 不符 → parse 拒绝", () => {
    const p = validProject() as unknown as Record<string, unknown>;
    expect(() => Project.parse({ ...p, schemaVersion: 99 })).toThrow();
  });

  it("守卫引用未声明变量 → validate 报悬空引用", () => {
    const p = validProject();
    (p.storylines[0]!.graph.edges[1]!.guard as { all: Array<{ var: string }> }).all[0]!.var = "mana";
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes("mana"))).toBe(true);
  });

  it("类型不匹配:number 守卫配字符串值 → 拒", () => {
    const p = validProject();
    const leaf = (p.storylines[0]!.graph.edges[1]!.guard as { all: Array<{ value: unknown }> }).all[0]!;
    leaf.value = "高";
    expect(validateProject(p).some((i) => i.message.includes("类型"))).toBe(true);
  });

  it("gt 用于 boolean 变量 → 拒", () => {
    const p = validProject();
    (p.storylines[0]!.graph.edges[1]!.guard as { all: Array<{ var: string; op: string; value: unknown }> }).all[0] = {
      var: "sawClue", op: "gt", value: true,
    };
    expect(validateProject(p).some((i) => i.message.includes("仅适用于 number"))).toBe(true);
  });

  it("add 用于 boolean 变量(效果) → 拒", () => {
    const p = validProject();
    p.shots[0]!.effects[0] = { key: "sawClue", op: "add", value: 1 };
    expect(validateProject(p).some((i) => i.message.includes("add 仅适用"))).toBe(true);
  });

  it("@ 引用不存在的实体 → 拒", () => {
    const p = validProject();
    p.shots[0]!.beats[0]!.description = "@ghost 现身,@主角 后退";
    p.shots[0]!.beats[0]!.dialogue = [{ id: "line_g", speaker: "旁白", text: "雾中传来 @ghost 的低语" }];
    const issues = validateProject(p);
    expect(issues.filter((i) => i.message.includes("不在设定集中")).length).toBeGreaterThanOrEqual(2);
  });

  it("缺 start / 缺 ending / 自环 / 悬空节点引用 → 各自报错", () => {
    const p = validProject();
    const g = p.storylines[0]!.graph;
    g.nodes = g.nodes.filter((n) => n.kind !== "start" && n.kind !== "ending");
    g.edges.push({ from: "n_s1", to: "n_s1", label: "自环" });
    g.edges.push({ from: "ghost", to: "n_s1" });
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes("start"))).toBe(true);
    expect(issues.some((i) => i.message.includes("ending"))).toBe(true);
    expect(issues.some((i) => i.message.includes("自环"))).toBe(true);
    expect(issues.some((i) => i.message.includes("from 节点"))).toBe(true);
  });

  it("ending 引用不存在的分镜 / 结局有出边 / 分镜被双节点引用 → 各自报错", () => {
    const p = validProject();
    const g = p.storylines[0]!.graph;
    g.nodes.push({ id: "n_x", kind: "ending", shot: "s_ghost" });
    g.edges.push({ from: "n_bad", to: "n_s1", label: "结局回流" });
    g.nodes.push({ id: "n_s1b", kind: "shot", shot: "s1" });
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes('分镜 "s_ghost" 不存在'))).toBe(true);
    expect(issues.some((i) => i.message.includes("结局节点不能有出边"))).toBe(true);
    expect(issues.some((i) => i.message.includes("只能挂一个"))).toBe(true);
  });

  it("守卫边排在兜底边之后 → 拒(求值序规则)", () => {
    const p = validProject();
    const g = p.storylines[0]!.graph;
    // 原 [start→s1, s1→good(守卫), s1→bad(兜底)] 合法;把守卫边挪到兜底边之后 → 非法
    g.edges = [g.edges[0]!, g.edges[2]!, g.edges[1]!];
    expect(validateProject(p).some((i) => i.message.includes("永不命中"))).toBe(true);
  });

  it("变量重复声明 / initial 类型不符 / min>max → 拒", () => {
    const p = validProject();
    p.variables.push({ key: "hp", type: "number", initial: 0 });
    p.variables.push({ key: "weird", type: "number", initial: "0" } as never);
    p.variables.push({ key: "range", type: "number", initial: 5, min: 10, max: 3 });
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes("重复声明"))).toBe(true);
    expect(issues.some((i) => i.message.includes("initial 类型"))).toBe(true);
    expect(issues.some((i) => i.message.includes("min(10) > max(3)"))).toBe(true);
  });
});

describe("剧情流与选角(ADR-028)", () => {
  it("双线 + 选角卡 + 镜象共享镜 + 实体变量 → validate 全通过", () => {
    expect(validateProject(multiPerspectiveProject())).toEqual([]);
  });

  it("旧 doc(顶层 graph):不归一化 parse 拒绝(strict);归一化后包成默认线", () => {
    const p = validProject() as unknown as Record<string, unknown>;
    const { storylines, ...rest } = p;
    const legacy = { ...rest, graph: (storylines as { graph: unknown }[])[0]!.graph };
    // strict schema 下顶层 graph 是未知键 → parse 直接拒绝,逼调用方先走 normalizeProjectDoc
    expect(() => Project.parse(legacy)).toThrow();
    const normalized = normalizeProjectDoc(legacy);
    const parsed = Project.parse(normalized) as ProjectT;
    expect(parsed.storylines).toHaveLength(1);
    expect(parsed.storylines[0]!.id).toBe("main");
    expect(parsed.storylines[0]!.graph.nodes).toHaveLength((storylines as { graph: { nodes: unknown[] } }[])[0]!.graph.nodes.length);
    expect(validateProject(parsed)).toEqual([]);
  });

  it("normalize 幂等:新形状 doc 原样返回", () => {
    const p = validProject() as unknown as Record<string, unknown>;
    expect(normalizeProjectDoc(p)).toBe(p);
  });

  it("多线无选角卡 → 拒;单主角选角卡(1 候选)→ 过(ADR-039 无单主角特例)", () => {
    const p1 = multiPerspectiveProject();
    p1.selection = undefined;
    expect(validateProject(p1).some((i) => i.message.includes("必须配选角卡"))).toBe(true);

    const p2 = validProject();
    p2.selection = { candidates: [{ character: "hero", storyline: "main" }] };
    expect(validateProject(p2)).toEqual([]);
  });

  it("配了选角卡但剧情流未被绑定 → 拒(孤儿线;原为软警告,ADR-039 升硬错)", () => {
    const p = multiPerspectiveProject();
    p.storylines.push({ id: "line_extra", title: "孤线", graph: { nodes: [], edges: [] } });
    expect(validateProject(p).some((i) => i.message.includes("未被选角卡绑定"))).toBe(true);
  });

  it("候选引用不存在剧情流 / 非人物实体 / 重复绑定 → 各自报错", () => {
    const p = multiPerspectiveProject();
    p.selection!.candidates[1]!.storyline = "line_ghost";
    let issues = validateProject(p);
    expect(issues.some((i) => i.message.includes('剧情流 "line_ghost" 不存在'))).toBe(true);

    const p2 = multiPerspectiveProject();
    p2.selection!.candidates[1]!.character = "alley"; // scene 实体
    issues = validateProject(p2);
    expect(issues.some((i) => i.message.includes("不是人物实体"))).toBe(true);

    const p3 = multiPerspectiveProject();
    p3.selection!.candidates[1]!.storyline = "line_shen"; // 与候选 0 重复绑定
    issues = validateProject(p3);
    expect(issues.some((i) => i.message.includes("重复绑定"))).toBe(true);
  });

  it("选择卡 goto 跳到另一线的分镜 → 拒(goto 限本线镜集合)", () => {
    const p = multiPerspectiveProject();
    p.shots[1]!.choices = [
      {
        id: "ch_test",
        anchorBeat: "b_s2a",
        narration: "",
        options: [{ id: "opt1", label: "去顾晚秋线", effects: [], goto: "s2b" }],
      },
    ];
    // options 至少 2 个
    p.shots[1]!.choices[0]!.options.push({ id: "opt2", label: "留下", effects: [] });
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes("不在本剧情流中"))).toBe(true);
  });

  it("镜象镜在同 shot 被双节点引用(单图内)仍拒;跨图共享合法", () => {
    const p = multiPerspectiveProject();
    const g = p.storylines[0]!.graph;
    g.nodes.push({ id: "n_open2", kind: "shot", shot: "s_open" }); // 同一线内重复引用
    expect(validateProject(p).some((i) => i.message.includes("只能挂一个"))).toBe(true);
    // 跨线共享(s_open 本就双线引用)已由「双线全通过」用例覆盖
  });

  it("storyline id 重复 → 拒", () => {
    const p = multiPerspectiveProject();
    p.storylines[1]!.id = "line_shen";
    const issues = validateProject(p);
    expect(issues.some((i) => i.message.includes("剧情流 id 重复"))).toBe(true);
  });
});

describe("实体变量(ADR-028)", () => {
  it("实体变量守卫/效果合法解析与校验", () => {
    const p = multiPerspectiveProject();
    expect(validateProject(p)).toEqual([]);
  });

  it("实体变量归属实体不存在 → 拒(validateProject 与 validateVariables 双路径)", () => {
    const p = multiPerspectiveProject();
    p.variables[1]!.entity = "ghost";
    expect(validateProject(p).some((i) => i.message.includes('实体 "ghost" 不在设定集中'))).toBe(true);
    expect(
      validateVariables(p.variables, new Set(p.codex.map((c) => c.id))).some((i) =>
        i.message.includes('实体 "ghost" 不在设定集中'),
      ),
    ).toBe(true);
  });

  it("同 key 全局与实体变量可并存;实体侧重复声明 → 拒", () => {
    const p = validProject();
    p.variables.push({ key: "affinity", entity: "hero", type: "number", initial: 0 }); // 与全局 affinity 不同复合键
    expect(validateProject(p).some((i) => i.message.includes("重复声明"))).toBe(false);
    p.variables.push({ key: "affinity", entity: "hero", type: "number", initial: 1 });
    expect(validateProject(p).some((i) => i.message.includes("重复声明"))).toBe(true);
  });

  it("效果带 entity 但该实体未声明此变量 → 拒(不会回退读全局)", () => {
    const p = multiPerspectiveProject();
    p.shots[1]!.effects[0] = { key: "hp", entity: "gu", op: "add", value: 1 }; // hp 只声明在全局
    expect(validateProject(p).some((i) => i.message.includes('"gu.hp"'))).toBe(true);
  });

  it("collectConditionVars 实体变量带 实体. 前缀", () => {
    expect(
      collectConditionVars({ all: [{ var: "trust", entity: "gu", op: "gte", value: 1 }, { var: "hp", op: "lt", value: 3 }] }),
    ).toEqual(["gu.trust", "hp"]);
  });
});

describe("结局信息(ADR-063)", () => {
  const issuesAt = (p: ProjectT) => validateProject(p).filter((i) => i.at.endsWith("ending.hintShot"));
  const endOf = (p: ProjectT, id: string) => p.shots.find((s) => s.id === id)!;

  it("基调、提示与可达的关键选择分镜 → 合法", () => {
    const p = validProject();
    endOf(p, "s_end_bad").ending = { tone: "bad", hint: "若在开场多留意线索,或许能看见晨光。", hintShot: "s1" };
    expect(validateProject(p)).toEqual([]);
  });

  it("只写基调或提示、不写关键选择分镜也合法", () => {
    const p = validProject();
    endOf(p, "s_end_good").ending = { tone: "good" };
    endOf(p, "s_end_bad").ending = { hint: "再试一次。" };
    expect(validateProject(p)).toEqual([]);
  });

  it("指向结局自己、不存在的分镜 → 报到 ending.hintShot", () => {
    const p = validProject();
    endOf(p, "s_end_good").ending = { hintShot: "s_end_good" };
    endOf(p, "s_end_bad").ending = { hintShot: "s_nope" };
    const msgs = issuesAt(p).map((i) => `${i.at}:${i.message}`);
    expect(msgs).toEqual([
      expect.stringContaining("shots.s_end_good.ending.hintShot:关键选择所在分镜不能是结局自己"),
      expect.stringContaining('shots.s_end_bad.ending.hintShot:关键选择所在分镜 "s_nope" 不存在'),
    ]);
  });

  it("分镜存在但不在结局所在剧情流里可达 → 报错", () => {
    const p = validProject();
    p.shots.push(Shot.parse({ id: "s_loose", intent: "", beats: [{ id: "b_l", durationMs: 1000, description: "", shotSize: "中景", cameraMove: "固定" }] }));
    endOf(p, "s_end_bad").ending = { hintShot: "s_loose" };
    expect(issuesAt(p)).toEqual([expect.objectContaining({ message: expect.stringContaining("从开始走不到") })]);
  });

  it("选择卡 goto 也算可达;没有入边、只靠选项跳到的分镜可以做关键选择分镜", () => {
    const p = validProject();
    p.storylines[0]!.graph.nodes.push({ id: "n_x", kind: "shot", shot: "s_x" });
    p.storylines[0]!.graph.edges.push({ from: "n_x", to: "n_bad" });
    p.shots.push(Shot.parse({ id: "s_x", intent: "", beats: [{ id: "b_x", durationMs: 1000, description: "", shotSize: "中景", cameraMove: "固定" }] }));
    endOf(p, "s1").choices = [
      { id: "c1", anchorBeat: "b_s1_2", narration: "", options: [{ id: "o1", label: "追", effects: [], goto: "s_x" }, { id: "o2", label: "留", effects: [] }] },
    ];
    expect(reachableShots(p.storylines[0]!.graph, (id) => (id === "s1" ? ["s_x"] : []))).toEqual(new Set(["s1", "s_end_good", "s_end_bad", "s_x"]));
    expect(reachableShots(p.storylines[0]!.graph, () => [])).toEqual(new Set(["s1", "s_end_good", "s_end_bad"]));
    endOf(p, "s_end_bad").ending = { hintShot: "s_x" };
    expect(issuesAt(p)).toEqual([]);
  });

  it("镜象结局:任一包含该结局的剧情流可达即可", () => {
    const p = multiPerspectiveProject();
    endOf(p, "s_end").ending = { hintShot: "s2b" };
    expect(issuesAt(p)).toEqual([]);
  });

  it("schema:提示至多 60 字,基调只有三档", () => {
    const base = { id: "s_t", intent: "", beats: [{ id: "b_t", durationMs: 1000, description: "", shotSize: "中景", cameraMove: "固定" }] };
    expect(Shot.safeParse({ ...base, ending: { hint: "字".repeat(61) } }).success).toBe(false);
    expect(Shot.safeParse({ ...base, ending: { tone: "sad" } }).success).toBe(false);
    expect(Shot.safeParse({ ...base, ending: { tone: "neutral", hint: "字".repeat(60) } }).success).toBe(true);
  });
});

describe("章节(ADR-064)", () => {
  /** 两章:开场一章,两个结局二章;有一句带条件的评语 */
  const chaptered = (): ProjectT => {
    const p = validProject();
    p.chapters = [
      { id: "ch1", title: "雾起", epigraph: "那年冬天,外滩起了雾。" },
      {
        id: "ch2",
        title: "雾散",
        recap: {
          event: "你查清了委托的来历",
          quotes: [
            { speaker: "hero", text: "这案子不简单。", condition: { var: "sawClue", op: "eq", value: true } },
            { speaker: "hero", text: "就这样吧。" },
          ],
        },
      },
    ];
    for (const s of p.shots) s.chapter = s.id === "s1" ? "ch1" : "ch2";
    return p;
  };

  it("章节齐全、分镜都归章 → 无错误、无覆盖问题、无警告", () => {
    const p = chaptered();
    expect(validateProject(p)).toEqual([]);
    expect(chapterCoverageIssues(p)).toEqual([]);
    expect(chapterWarnings(p)).toEqual([]);
  });

  it("没有章节的作品:覆盖检查与警告恒为空", () => {
    const p = validProject();
    expect(chapterCoverageIssues(p)).toEqual([]);
    expect(chapterWarnings(p)).toEqual([]);
  });

  it("分镜指向不存在的章、章节 id 重复 → 报错", () => {
    const p = chaptered();
    p.shots[0]!.chapter = "ch9";
    p.chapters!.push({ id: "ch1", title: "重复" });
    const msgs = validateProject(p).map((i) => `${i.at}:${i.message}`);
    expect(msgs).toContain("chapters.ch1:章节 id 重复");
    expect(msgs).toContain('shots.s1.chapter:所属章节 "ch9" 不存在');
  });

  it("评语说话人须是设定集里的人物;条件变量须已声明且类型相符;@ 引用须存在", () => {
    const quotes = [
      { speaker: "office", text: "……" },
      { speaker: "ghost", text: "……" },
      { speaker: "hero", text: "……", condition: { var: "nope", op: "eq" as const, value: 1 } },
      { speaker: "hero", text: "……", condition: { var: "hp", op: "eq" as const, value: "高" } },
      { speaker: "hero", text: "见过 @nobody" },
    ];
    const issues = validateChapters([{ id: "ch1", title: "一", recap: { event: "完成", quotes } }], {
      codex: validProject().codex,
      variables: validProject().variables,
    }).map((i) => `${i.at}:${i.message}`);
    expect(issues).toEqual([
      expect.stringContaining('chapters.ch1.recap.quotes[0]:评语只能由人物来说("事务所" 是 scene)'),
      expect.stringContaining('chapters.ch1.recap.quotes[1]:评语的说话人 "ghost" 不在设定集中'),
      expect.stringContaining('chapters.ch1.recap.quotes[2].condition:引用了未声明的变量 "nope"'),
      expect.stringContaining("chapters.ch1.recap.quotes[3].condition:比较值类型(string)"),
      expect.stringContaining('chapters.ch1.recap.quotes[4].text:@"nobody" 不在设定集中'),
    ]);
  });

  it("单个条件的变量校验(AI 起草的评语用):组合条件逐叶检查;没问题为空", () => {
    const vars = validProject().variables;
    expect(validateCondition({ all: [{ var: "hp", op: "gte", value: 1 }, { not: { var: "hp", op: "eq", value: 0 } }] }, vars)).toEqual([]);
    expect(validateCondition({ any: [{ var: "nope", op: "eq", value: 1 }, { var: "hp", op: "eq", value: "高" }] }, vars, "q").map((i) => i.at)).toEqual(["q.any[0]", "q.any[1]"]);
  });

  it("有章节时可达分镜没分章 → 覆盖问题(发布才拦),validateProject 不报", () => {
    const p = chaptered();
    delete p.shots.find((s) => s.id === "s_end_bad")!.chapter;
    expect(validateProject(p)).toEqual([]);
    expect(chapterCoverageIssues(p)).toEqual([
      { at: "shots.s_end_bad.chapter", message: expect.stringContaining("分镜「遗憾离场」还没分章") },
    ]);
  });

  it("不可达的分镜不要求分章;只靠选项跳到的分镜要求", () => {
    const p = chaptered();
    p.shots.push(Shot.parse({ id: "s_loose", intent: "", beats: [{ id: "b_l", durationMs: 1000, description: "", shotSize: "中景", cameraMove: "固定" }] }));
    expect(chapterCoverageIssues(p)).toEqual([]);
    p.storylines[0]!.graph.nodes.push({ id: "n_x", kind: "shot", shot: "s_loose" });
    p.storylines[0]!.graph.edges.push({ from: "n_x", to: "n_bad" });
    p.shots[0]!.choices = [
      { id: "c1", anchorBeat: "b_s1_2", narration: "", options: [{ id: "o1", label: "追", effects: [], goto: "s_loose" }, { id: "o2", label: "留", effects: [] }] },
    ];
    expect(chapterCoverageIssues(p).map((i) => i.at)).toEqual(["shots.s_loose.chapter"]);
  });

  it("沿连线或选项跳转走回更靠前的章 → 警告(倒叙),不进 validateProject", () => {
    const p = chaptered();
    p.storylines[0]!.graph.nodes.push({ id: "n_back", kind: "shot", shot: "s_back" });
    p.storylines[0]!.graph.edges.push({ from: "n_s1", to: "n_back" }, { from: "n_back", to: "n_bad" });
    p.shots.push(Shot.parse({ id: "s_back", title: "回忆", chapter: "ch2", intent: "", beats: [{ id: "b_k", durationMs: 1000, description: "", shotSize: "中景", cameraMove: "固定" }] }));
    expect(chapterWarnings(p)).toEqual([]);
    // 改成二章 → 一章:回忆在二章,跳回开场所在的一章
    p.shots.find((s) => s.id === "s_back")!.choices = [
      { id: "c1", anchorBeat: "b_k", narration: "", options: [{ id: "o1", label: "回到开场", effects: [], goto: "s1" }, { id: "o2", label: "走", effects: [] }] },
    ];
    const w = chapterWarnings(p);
    expect(w).toEqual([{ at: "shots.s_back.choices", message: expect.stringContaining("从第 2 章「雾散」连回第 1 章「雾起」(倒叙)") }]);
    expect(validateProject(p)).toEqual([]);
  });

  it("schema:章名 ≤ 40 字、题记 ≤ 120 字、事件 ≤ 60 字、评语 1～12 句、最多 30 章;结局可关结算", () => {
    expect(Chapter.safeParse({ id: "ch1", title: "字".repeat(41) }).success).toBe(false);
    expect(Chapter.safeParse({ id: "ch1", title: "一", epigraph: "字".repeat(121) }).success).toBe(false);
    expect(Chapter.safeParse({ id: "ch1", title: "一", recap: { event: "字".repeat(61), quotes: [{ speaker: "hero", text: "嗯" }] } }).success).toBe(false);
    expect(Chapter.safeParse({ id: "ch1", title: "一", recap: { event: "完", quotes: [] } }).success).toBe(false);
    const q = { speaker: "hero", text: "嗯" };
    expect(Chapter.safeParse({ id: "ch1", title: "一", recap: { event: "完", quotes: Array(13).fill(q) } }).success).toBe(false);
    expect(Chapter.safeParse({ id: "ch1", title: "一", recap: { event: "完", quotes: Array(12).fill(q) } }).success).toBe(true);
    expect(Chapter.safeParse({ id: "ch1", title: "一", extra: 1 }).success).toBe(false);
    const p = validProject();
    const many = Array.from({ length: MAX_CHAPTERS + 1 }, (_, i) => ({ id: `ch${i + 10}`, title: `${i}` }));
    expect(Project.safeParse({ ...p, chapters: many }).success).toBe(false);
    expect(Project.safeParse({ ...p, chapters: many.slice(0, MAX_CHAPTERS) }).success).toBe(true);
    const base = { id: "s_t", intent: "", beats: [{ id: "b_t", durationMs: 1000, description: "", shotSize: "中景", cameraMove: "固定" }] };
    expect(Shot.safeParse({ ...base, ending: { recap: false } }).success).toBe(true);
    expect(Shot.safeParse({ ...base, chapter: "第一章" }).success).toBe(false);
  });
});

describe("图鉴资料(ADR-063)", () => {
  const card = (p: ProjectT, id: string) => p.codex.find((c) => c.id === id)!;

  it("头衔、一句介绍、小传、别称、相关条目 → 合法", () => {
    const p = validProject();
    card(p, "hero").player = { title: "私家侦探", intro: "外滩最沉默的侦探。", bio: "早年在巡捕房做事。", aliases: ["沈先生"], related: ["office"] };
    card(p, "office").player = { visible: false, announce: false };
    expect(validateProject(p)).toEqual([]);
  });

  it("相关条目指向自己、不存在的实体 → 报到 player.related", () => {
    const p = validProject();
    card(p, "hero").player = { related: ["hero", "ghost"] };
    expect(validateProject(p).filter((i) => i.at === "codex.hero.player.related").map((i) => i.message)).toEqual([
      "相关条目不能是自己",
      '相关条目 "ghost" 不在设定集中',
    ]);
  });

  it("别称与别的实体重名 → 软警告", () => {
    const p = validProject();
    card(p, "hero").player = { aliases: ["事务所"] };
    expect(projectWarnings(p).map((w) => w.at)).toContain("codex.hero.player.aliases");
  });

  it("schema:头衔 ≤ 20、介绍 ≤ 40、小传 ≤ 600、别称至多 5 个", () => {
    const base = { id: "e_x", type: "item", name: "玉佩", visual: { prompt: "", slots: [] } };
    expect(EntityCard.safeParse({ ...base, player: { title: "字".repeat(21) } }).success).toBe(false);
    expect(EntityCard.safeParse({ ...base, player: { intro: "字".repeat(41) } }).success).toBe(false);
    expect(EntityCard.safeParse({ ...base, player: { bio: "字".repeat(601) } }).success).toBe(false);
    expect(EntityCard.safeParse({ ...base, player: { aliases: ["a", "b", "c", "d", "e", "f"] } }).success).toBe(false);
    expect(EntityCard.safeParse({ ...base, player: { unlock: true } }).success).toBe(false);
    expect(EntityCard.safeParse({ ...base, player: { title: "字".repeat(20), intro: "字".repeat(40), bio: "字".repeat(600) } }).success).toBe(true);
  });
});

describe("projectWarnings(软警告)", () => {
  it("镜象镜含 effects → 警告(不可达剧情流已升为 validateProject 硬错,不在此处)", () => {
    const p = multiPerspectiveProject();
    // s_open 双线共享:直接给 s_open 加 effects 制造镜象含效果
    p.shots[0]!.effects = [{ key: "hp", op: "set", value: 50 }];
    const warns = projectWarnings(p);
    expect(warns.some((w) => w.message.includes("镜象"))).toBe(true);
    expect(warns.some((w) => w.message.includes("不可达"))).toBe(false);
  });

  it("干净项目无警告", () => {
    expect(projectWarnings(multiPerspectiveProject())).toEqual([]);
  });
});

describe("validateGraph(画布保存路径)", () => {
  it("合法图 + 正确上下文 → 通过", () => {
    const p = validProject();
    expect(
      validateGraph(p.storylines[0]!.graph, { variables: p.variables, shotIds: new Set(p.shots.map((s) => s.id)) }),
    ).toEqual([]);
  });

  it("shot 节点引用不存在的分镜 / 守卫引用未声明变量 → 各自报错", () => {
    const p = validProject();
    const g = structuredClone(p.storylines[0]!.graph);
    g.nodes.push({ id: "n_s9", kind: "shot", shot: "s9" });
    g.edges.push({ from: "n_s1", to: "n_bad", guard: { var: "mana", op: "gte", value: 1 } });
    const issues = validateGraph(g, { variables: p.variables, shotIds: new Set(["s1"]) });
    expect(issues.some((i) => i.message.includes('分镜 "s9" 不存在'))).toBe(true);
    expect(issues.some((i) => i.message.includes('未声明的变量 "mana"'))).toBe(true);
  });
});

describe("ensureEdgeOrder", () => {
  it("守卫边排前、无守卫兜底边殿后(同源求值序)", () => {
    const edges = ensureEdgeOrder([
      { from: "a", to: "b" },
      { from: "a", to: "c", guard: { var: "hp", op: "gte", value: 1 } },
      { from: "a", to: "d" },
    ]);
    expect(edges.map((e) => e.to)).toEqual(["c", "b", "d"]);
  });
});

describe("collectConditionVars(变量引用计数)", () => {
  it("递归收集且/或/非,按出现次数累计", () => {
    const names = collectConditionVars({
      all: [
        { var: "trust", op: "gte", value: 2 },
        { any: [{ var: "trust", op: "eq", value: 1 }, { not: { var: "seen_key", op: "eq", value: true } }] },
      ],
    });
    expect(names.sort()).toEqual(["seen_key", "trust", "trust"]);
  });

  it("单叶子返回单元素", () => {
    expect(collectConditionVars({ var: "hp", op: "lt", value: 3 })).toEqual(["hp"]);
  });
});

describe("Beat.videoprompt(修订 ADR-026)", () => {
  const full = {
    id: "b1",
    durationMs: 3000,
    description: "测试",
    shotSize: "特写",
    cameraMove: "推",
    lighting: "冷光",
    dialogue: [],
    sfx: "心跳",
    videoprompt: { src: "ai", text: "AI 写的视频提示词", sourceHash: { beat: "a", style: "b", entities: "c" }, writtenAt: "2026-12-17T00:00:00.000Z" },
  };

  it("AI 写的和自己写的往返保留", () => {
    expect(Beat.parse(full).videoprompt).toEqual(full.videoprompt);
    const mine = { src: "mine", text: "自己写的", writtenAt: "2026-12-17T00:00:00.000Z" };
    expect(Beat.parse({ ...full, videoprompt: mine }).videoprompt).toEqual(mine);
  });

  it("没有 videoprompt = 跟随剧本", () => {
    const { videoprompt: _drop, ...follow } = full;
    expect(Beat.parse(follow).videoprompt).toBeUndefined();
  });

  it("旧形状(shotPrompt / motionPrompt / origin / edited)读不过,由内容迁移转换", () => {
    expect(() => Beat.parse({ ...full, videoprompt: { shotPrompt: "x", motionPrompt: "y", origin: "ai", edited: false } })).toThrow();
  });

  it("空文字、自己写的带指纹、未知字段都拒绝", () => {
    expect(() => Beat.parse({ ...full, videoprompt: { ...full.videoprompt, text: "" } })).toThrow();
    expect(() => Beat.parse({ ...full, videoprompt: { src: "mine", text: "x", writtenAt: "t", sourceHash: full.videoprompt.sourceHash } })).toThrow();
    expect(() => Beat.parse({ ...full, videoprompt: { ...full.videoprompt, extra: 1 } })).toThrow();
  });
});

describe("validateShotChoices 进镜效果", () => {
  const variables = [
    { key: "hp", type: "number" as const, initial: 100 },
    { key: "sawClue", type: "boolean" as const, initial: false },
  ];
  const shotWith = (effects: unknown[]) =>
    Shot.parse({ id: "s1", beats: [{ id: "beat_1", description: "开场" }], effects });

  it("合法的进镜效果不报错", () => {
    const shot = shotWith([
      { key: "hp", op: "add", value: -10 },
      { key: "sawClue", op: "set", value: true },
    ]);
    expect(validateShotChoices(shot, { variables, shotIds: new Set(["s1"]) })).toEqual([]);
  });

  it("未声明变量、add 非 number、值类型不符都会被拦下", () => {
    const shot = shotWith([
      { key: "ghost", op: "set", value: 1 },
      { key: "sawClue", op: "add", value: 1 },
      { key: "hp", op: "set", value: "满血" },
    ]);
    const issues = validateShotChoices(shot, { variables, shotIds: new Set(["s1"]) });
    expect(issues.map((i) => i.at)).toEqual(["effects", "effects", "effects"]);
    expect(issues[0]!.message).toContain("未声明");
    expect(issues[1]!.message).toContain("add 仅适用于 number");
    expect(issues[2]!.message).toContain("类型");
  });
});

describe("选择卡待机画面(ADR-063 C8)", () => {
  const shotWith = (idle: unknown) =>
    Shot.parse({
      id: "s1",
      beats: [{ id: "beat_1", description: "开场" }, { id: "beat_2", description: "对峙" }],
      choices: [{ id: "ch_1", anchorBeat: "beat_2", options: [{ id: "o1", label: "进" }, { id: "o2", label: "退" }], idle }],
    });

  it("本幕的拍与视频资产都可以做片段;区间可缺省", () => {
    const shot = shotWith({ clips: [{ src: { beat: "beat_2" }, from: 1.5, to: 4 }, { src: { asset: { assetId: "v-1" } } }] });
    expect(shot.choices[0]!.idle!.clips).toHaveLength(2);
    expect(validateShotChoices(shot, { variables: [], shotIds: new Set(["s1"]) })).toEqual([]);
  });

  it("引用不在本幕的拍 → 拦保存", () => {
    const shot = shotWith({ clips: [{ src: { beat: "beat_x" } }] });
    expect(validateShotChoices(shot, { variables: [], shotIds: new Set(["s1"]) }).map((i) => i.message).join()).toContain("不在本幕");
  });

  it("片段不足 1 秒、超过 4 段、没有片段、来源两种都写 → schema 拒绝", () => {
    expect(() => shotWith({ clips: [{ src: { beat: "beat_1" }, from: 2, to: 2.5 }] })).toThrow(/至少 1 秒/);
    expect(() => shotWith({ clips: Array.from({ length: 5 }, () => ({ src: { beat: "beat_1" } })) })).toThrow();
    expect(() => shotWith({ clips: [] })).toThrow();
    expect(() => shotWith({ clips: [{ src: { beat: "beat_1", asset: { assetId: "v-1" } } }] })).toThrow();
  });
});

describe("validateShotChoices 选项出现条件(ADR-057)", () => {
  const variables = [
    { key: "trust", type: "number" as const, initial: 0 },
    { key: "hasNote", type: "boolean" as const, initial: false },
  ];
  const shotWith = (options: unknown[]) =>
    Shot.parse({
      id: "s1",
      beats: [{ id: "beat_1", description: "开场" }],
      choices: [{ id: "ch_1", anchorBeat: "beat_1", options }],
    });

  it("有无条件兜底选项、条件引用合法 → 不报错;lockedDisplay/lockedHint 可解析", () => {
    const shot = shotWith([
      { id: "o1", label: "出示手稿", condition: { var: "hasNote", op: "eq", value: true }, lockedHint: "需要手稿" },
      { id: "o2", label: "坦白", condition: { var: "trust", op: "gte", value: 3 }, lockedDisplay: "hide" },
      { id: "o3", label: "沉默" },
    ]);
    expect(shot.choices![0]!.options[1]!.lockedDisplay).toBe("hide");
    expect(validateShotChoices(shot, { variables, shotIds: new Set(["s1"]) })).toEqual([]);
  });

  it("所有选项都带条件 → 拦保存;条件引用未声明变量或类型不符 → 拦保存", () => {
    const shot = shotWith([
      { id: "o1", label: "出示手稿", condition: { var: "ghost", op: "eq", value: true } },
      { id: "o2", label: "坦白", condition: { var: "trust", op: "gte", value: "高" } },
    ]);
    const issues = validateShotChoices(shot, { variables, shotIds: new Set(["s1"]) });
    expect(issues.map((i) => i.message).join("\n")).toMatch(/未声明[\s\S]*类型[\s\S]*至少要有一个不设出现条件/);
  });

  it("问询选项(ADR-063 C5):整张卡都是问询 → 拦保存;离开的选项都带条件 → 拦保存;有无条件的离开选项 → 通过", () => {
    const ids = new Set(["s1"]);
    const msg = (options: unknown[]) => validateShotChoices(shotWith(options), { variables, shotIds: ids }).map((i) => i.message).join("\n");
    expect(msg([{ id: "o1", label: "问", revisit: true }, { id: "o2", label: "再问", revisit: true }])).toContain("至少要有一个不是问询的选项");
    expect(msg([{ id: "o1", label: "问", revisit: true }, { id: "o2", label: "走", condition: { var: "trust", op: "gte", value: 3 } }])).toContain("也不是问询");
    expect(msg([{ id: "o1", label: "问", revisit: true, condition: { var: "trust", op: "gte", value: 3 } }, { id: "o2", label: "走" }])).toBe("");
  });

  it("问询选项跳到结局分镜 → 软警告", () => {
    const shot = shotWith([{ id: "o1", label: "问禁忌", revisit: true, goto: "end" }, { id: "o2", label: "走", goto: "end" }]);
    expect(choiceWarnings(shot, new Set(["end"])).map((w) => w.message).join()).toContain("问询选项跳到了结局分镜");
    expect(choiceWarnings(shot).map((w) => w.message).join()).not.toContain("问询选项");
  });

  it("lockedHint 超过 60 字 → schema 拒绝", () => {
    expect(() => shotWith([{ id: "o1", label: "a", lockedHint: "字".repeat(61) }, { id: "o2", label: "b" }])).toThrow();
  });
});

describe("characterRefOf(人物参考,ADR-056)", () => {
  const card = (visual: unknown) => EntityCard.parse({ id: "ned", type: "character", name: "尼德·兰", visual });

  it("有定妆照取定妆照", () => {
    const c = card({ prompt: "", slots: [{ slot: "portrait", asset: { assetId: "set1" } }], anchor: { assetId: "anc", variant: "anchor_b" } });
    expect(characterRefOf(c)).toEqual({ assetId: "anc", variant: "anchor_b" });
  });

  it("没有定妆照取首个主图槽位,图组文件按槽位名定位", () => {
    const c = card({ prompt: "", slots: [{ slot: "full_front", asset: { assetId: "set1" } }, { slot: "portrait", asset: { assetId: "set1", variant: "full_left" } }] });
    expect(characterRefOf(c)).toEqual({ assetId: "set1", variant: "full_left" });
    expect(characterRefOf(card({ prompt: "", slots: [] }))).toBeUndefined();
  });
});
