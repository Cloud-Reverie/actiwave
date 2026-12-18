import { describe, expect, it } from "vitest";
import { Project, Shot } from "./types";
import { exportScript, importScript, SCRIPT_FORMAT, type ScriptBoard, type ScriptFile } from "./script";

const shot = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id, beats: [{ id: `${id}_b`, description: id }], ...extra });

/** 一条线:开始 → 甲板(选择卡)→ 信任 ≥ 1 去「同行」,否则「离开」 */
function sample(): Project {
  return Project.parse({
    schemaVersion: 1,
    meta: { title: "海底两万里", tags: [], synopsis: "测试" },
    premise: "1868 年",
    style: { prompt: "写实" },
    variables: [
      { key: "trust", entity: "nemo", type: "number", initial: 0, min: -3, max: 3 },
      { key: "manuscript", type: "boolean", initial: false },
    ],
    codex: [
      { id: "nemo", type: "character", name: "尼摩", profile: "船长", visual: { prompt: "", slots: [{ slot: "portrait", asset: { assetId: "a-1" } }] } },
      { id: "sea", type: "scene", name: "海", visual: { prompt: "", slots: [] } },
    ],
    storylines: [
      {
        id: "main",
        title: "主线",
        graph: {
          nodes: [
            { id: "n_start", kind: "start" },
            { id: "n_deck", kind: "shot", shot: "deck" },
            { id: "n_with", kind: "ending", shot: "with" },
            { id: "n_away", kind: "ending", shot: "away" },
          ],
          edges: [
            { from: "n_start", to: "n_deck" },
            { from: "n_deck", to: "n_with", guard: { var: "trust", entity: "nemo", op: "gte", value: 1 }, label: "同行" },
            { from: "n_deck", to: "n_away" },
          ],
        },
      },
    ],
    shots: [
      shot("deck", {
        beats: [{ id: "b1", description: "@尼摩 站在 @海 边", dialogue: [{ id: "line_t1", speaker: "尼摩", text: "你好", voice: { asset: { assetId: "v-1" }, text: "你好" } }] }],
        choices: [
          {
            id: "c1",
            anchorBeat: "b1",
            narration: "",
            options: [
              { id: "o1", label: "信任他", effects: [{ key: "trust", entity: "nemo", op: "add", value: 1 }] },
              { id: "o2", label: "拿手稿", effects: [], condition: { var: "manuscript", op: "eq", value: false } },
            ],
          },
        ],
      }),
      shot("with"),
      shot("away"),
    ],
  });
}

const fileOf = (p: Project, boards?: ScriptBoard[]): ScriptFile =>
  exportScript({
    project: { title: p.meta.title, synopsis: p.meta.synopsis, premise: p.premise, stylePrompt: p.style.prompt, variables: p.variables },
    codex: p.codex,
    storylines: p.storylines.map((l) => ({ id: l.id, title: l.title ?? l.id, graph: l.graph, layout: { nodes: { n_deck: { x: 10, y: 20 } } } })),
    shots: p.shots,
    ...(boards ? { boards } : {}),
  });

describe("剧本导入导出(整改计划 3.2,ADR-059)", () => {
  it("导出时实体引用写名称", () => {
    const f = fileOf(sample());
    expect(f.format).toBe(SCRIPT_FORMAT);
    expect(f.project.variables[0]!.entity).toBe("尼摩");
    expect(f.storylines[0]!.graph.edges[1]!.guard).toMatchObject({ entity: "尼摩" });
    expect(f.shots[0]!.choices[0]!.options[0]!.effects[0]).toMatchObject({ entity: "尼摩" });
  });

  it("原样导入:结构与导出前完全一致,画布排布带回", () => {
    const src = sample();
    const r = importScript(JSON.parse(JSON.stringify(fileOf(src))));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project).toEqual(src);
    expect(r.storylines[0]!.layout).toEqual({ nodes: { n_deck: { x: 10, y: 20 } } });
    expect(r.warnings).toEqual([]);
  });

  it("结局信息(ADR-063)随剧本往返;关键选择分镜走不到时整体不受理", () => {
    const src = sample();
    src.shots.find((s) => s.id === "away")!.ending = { tone: "bad", hint: "在甲板上多信他一次。", hintShot: "deck" };
    const r = importScript(JSON.parse(JSON.stringify(fileOf(src))));
    expect(r.ok && r.project).toEqual(src);

    const f = JSON.parse(JSON.stringify(fileOf(src)));
    f.shots.push({ id: "loose", beats: [{ id: "loose_b", description: "" }] });
    f.shots.find((s: { id: string }) => s.id === "away").ending.hintShot = "loose";
    const bad = importScript(f);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues.map((i) => i.message).join()).toContain("从开始走不到");
  });

  it("图鉴资料(ADR-063)随剧本往返;相关条目在文件里写名称", () => {
    const src = sample();
    src.codex[0]!.player = { title: "船长", intro: "鹦鹉螺号的主人。", aliases: ["船长"], related: ["sea"] };
    const f = fileOf(src);
    expect(f.codex[0]!.player).toMatchObject({ related: ["海"] });
    const r = importScript(JSON.parse(JSON.stringify(f)));
    expect(r.ok && r.project).toEqual(src);
  });

  it("问询选项(ADR-063 C5)随剧本往返;问询分支的分镜可以不连线;整张卡都是问询时整体不受理", () => {
    const src = sample();
    src.storylines[0]!.graph.nodes.push({ id: "n_ask", kind: "shot", shot: "ask" });
    src.shots.push(Shot.parse(shot("ask")));
    src.shots[0]!.choices![0]!.options.push({ id: "o3", label: "问来历", effects: [], goto: "ask", revisit: true });
    const r = importScript(JSON.parse(JSON.stringify(fileOf(src))));
    expect(r.ok && r.project).toEqual(src);

    const f = JSON.parse(JSON.stringify(fileOf(src)));
    for (const o of f.shots[0].choices[0].options) o.revisit = true;
    const bad = importScript(f);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues.map((i) => i.message).join()).toContain("至少要有一个不是问询的选项");
  });

  it("人名题卡(ADR-063 C6)随剧本往返;文件里写人物名称", () => {
    const src = sample();
    src.shots[0]!.beats[0]!.card = { entity: "nemo", title: "鹦鹉螺号船长" };
    const f = fileOf(src);
    expect(f.shots[0]!.beats[0]!.card).toEqual({ entity: "尼摩", title: "鹦鹉螺号船长" });
    const r = importScript(JSON.parse(JSON.stringify(f)));
    expect(r.ok && r.project).toEqual(src);
  });

  it("待机画面(ADR-063 C8)随剧本往返;引用的视频资产不属于目标作品时去掉那一段,一段不剩去掉待机画面", () => {
    const src = sample();
    src.shots[0]!.choices[0]!.idle = { clips: [{ src: { beat: "b1" }, from: 1, to: 3 }, { src: { asset: { assetId: "v-9" } } }] };
    const f = fileOf(src);
    const r = importScript(JSON.parse(JSON.stringify(f)));
    expect(r.ok && r.project).toEqual(src);
    const filtered = importScript(JSON.parse(JSON.stringify(f)), { knownAssetIds: new Set(["a-1", "v-1"]) });
    expect(filtered.ok && filtered.project.shots[0]!.choices[0]!.idle).toEqual({ clips: [{ src: { beat: "b1" }, from: 1, to: 3 }] });
    expect(filtered.ok && filtered.warnings).toEqual([{ path: "shots[0].choices[0].idle.clips[1]", message: "资产 v-9 不在这个作品里,已去掉引用" }]);
    src.shots[0]!.choices[0]!.idle = { clips: [{ src: { asset: { assetId: "v-9" } } }] };
    const none = importScript(JSON.parse(JSON.stringify(fileOf(src))), { knownAssetIds: new Set(["a-1", "v-1"]) });
    expect(none.ok && none.project.shots[0]!.choices[0]!).not.toHaveProperty("idle");
  });

  it("回响(ADR-063 C7)随剧本往返;说话人写人物名称;配音资产不属于目标作品时去掉", () => {
    const src = sample();
    src.shots[1]!.echoes = [{ speaker: "nemo", text: "你终究还是走了。", voice: { asset: { assetId: "v-2" }, text: "你终究还是走了。" } }];
    const f = fileOf(src);
    expect(f.shots[1]!.echoes).toEqual([{ speaker: "尼摩", text: "你终究还是走了。", voice: { asset: { assetId: "v-2" }, text: "你终究还是走了。" } }]);
    const r = importScript(JSON.parse(JSON.stringify(f)));
    expect(r.ok && r.project).toEqual(src);
    const filtered = importScript(JSON.parse(JSON.stringify(f)), { knownAssetIds: new Set(["a-1", "v-1"]) });
    expect(filtered.ok && filtered.project.shots[1]!.echoes).toEqual([{ speaker: "nemo", text: "你终究还是走了。" }]);
    expect(filtered.ok && filtered.warnings).toEqual([{ path: "shots[1].echoes[0].voice", message: "资产 v-2 不在这个作品里,已去掉引用" }]);
  });

  it("章节(ADR-064)随剧本往返:评语说话人与条件实体写名称;分镜归章;资产不属于目标作品时去掉", () => {
    const src = sample();
    src.chapters = [
      { id: "ch1", title: "登船", epigraph: "鹦鹉螺号", cover: { assetId: "a-1" }, backdrop: { landscape: { assetId: "a-1" }, portrait: { assetId: "p-9" } } },
      {
        id: "ch2",
        title: "抉择",
        cover: { assetId: "c-9" },
        recap: {
          event: "你在甲板上做了选择",
          quotes: [
            { speaker: "nemo", text: "你信我。", condition: { var: "trust", entity: "nemo", op: "gte", value: 1 }, voice: { asset: { assetId: "v-1" }, text: "你信我。" } },
            { speaker: "nemo", text: "再会。", voice: { asset: { assetId: "v-3" }, text: "再会。" } },
          ],
        },
      },
    ];
    src.shots[0]!.chapter = "ch1";
    src.shots[1]!.chapter = "ch2";
    src.shots[2]!.chapter = "ch2";
    src.shots[2]!.ending = { recap: false };
    const f: ScriptFile = {
      ...fileOf(src),
    };
    f.project.chapters = exportScript({ project: { ...f.project, chapters: src.chapters }, codex: src.codex, storylines: [], shots: [] }).project.chapters;
    const quote0 = f.project.chapters![1]!.recap!.quotes[0]!;
    expect(quote0.speaker).toBe("尼摩");
    expect(quote0.condition).toEqual({ var: "trust", entity: "尼摩", op: "gte", value: 1 });
    const r = importScript(JSON.parse(JSON.stringify(f)));
    expect(r.ok && r.project).toEqual(src);
    expect(r.ok && r.info.chapters).toEqual(src.chapters);
    const filtered = importScript(JSON.parse(JSON.stringify(f)), { knownAssetIds: new Set(["a-1", "v-1"]) });
    expect(filtered.ok && filtered.project.chapters).toEqual([
      { id: "ch1", title: "登船", epigraph: "鹦鹉螺号", cover: { assetId: "a-1" }, backdrop: { landscape: { assetId: "a-1" } } },
      {
        id: "ch2",
        title: "抉择",
        recap: {
          event: "你在甲板上做了选择",
          quotes: [
            { speaker: "nemo", text: "你信我。", condition: { var: "trust", entity: "nemo", op: "gte", value: 1 }, voice: { asset: { assetId: "v-1" }, text: "你信我。" } },
            { speaker: "nemo", text: "再会。" },
          ],
        },
      },
    ]);
    expect(filtered.ok && filtered.warnings.map((w) => w.path)).toEqual([
      "project.chapters[0].backdrop.portrait",
      "project.chapters[1].cover",
      "project.chapters[1].recap.quotes[1].voice",
    ]);
  });

  it("章节:缺 id 自动补;分镜指向不存在的章、评语说话人不是人物 → 整体不受理;结构错误报文件位置", () => {
    const src = sample();
    const f = fileOf(src);
    f.project.chapters = [{ title: "无名" } as never];
    const r = importScript(JSON.parse(JSON.stringify(f)), { newId: (p) => `${p}_auto` });
    expect(r.ok && r.project.chapters).toEqual([{ id: "ch_auto", title: "无名" }]);
    f.shots[0]!.chapter = "ch9";
    f.project.chapters = [{ id: "ch1", title: "一", recap: { event: "完", quotes: [{ speaker: "海", text: "……" }] } }];
    const bad = importScript(JSON.parse(JSON.stringify(f)));
    expect(!bad.ok && bad.issues.map((i) => i.message)).toEqual([
      expect.stringContaining("评语只能由人物来说"),
      expect.stringContaining('所属章节 "ch9" 不存在'),
    ]);
    f.project.chapters = [{ id: "ch1", title: "" }];
    const shape = importScript(JSON.parse(JSON.stringify(f)));
    expect(!shape.ok && shape.issues[0]!.path).toBe("project.chapters[0].title");
  });

  it("画卷背景(ADR-063 C9)随剧情线往返;横版不属于目标作品时整个去掉,竖版不属于时只去掉竖版;格式不对整体不受理", () => {
    const f = fileOf(sample());
    f.storylines[0]!.backdrop = { landscape: { assetId: "a-1" }, portrait: { assetId: "p-9" } };
    const kept = importScript(JSON.parse(JSON.stringify(f)));
    expect(kept.ok && kept.storylines[0]!.backdrop).toEqual({ landscape: { assetId: "a-1" }, portrait: { assetId: "p-9" } });
    expect(kept.ok && kept.project.storylines[0]).not.toHaveProperty("backdrop");
    const known = new Set(["a-1", "v-1"]);
    const noPortrait = importScript(JSON.parse(JSON.stringify(f)), { knownAssetIds: known });
    expect(noPortrait.ok && noPortrait.storylines[0]!.backdrop).toEqual({ landscape: { assetId: "a-1" } });
    expect(noPortrait.ok && noPortrait.warnings.map((w) => w.path)).toContain("storylines[0].backdrop.portrait");
    f.storylines[0]!.backdrop = { landscape: { assetId: "x-1" } };
    const none = importScript(JSON.parse(JSON.stringify(f)), { knownAssetIds: known });
    expect(none.ok && none.storylines[0]).not.toHaveProperty("backdrop");
    const bad = importScript({ ...JSON.parse(JSON.stringify(f)), storylines: [{ ...JSON.parse(JSON.stringify(f.storylines[0])), backdrop: { portrait: { assetId: "a-1" } } }] });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.issues[0]!.path).toBe("storylines[0].backdrop.landscape");
  });

  it("图鉴名称(ADR-063 C3)随作品信息往返,由服务端归一", () => {
    const p = sample();
    const f = exportScript({
      project: { title: p.meta.title, premise: p.premise, stylePrompt: p.style.prompt, variables: p.variables, codexLabels: { title: "海图志", custom: "名词" } },
      codex: p.codex,
      storylines: p.storylines.map((l) => ({ id: l.id, title: l.title ?? l.id, graph: l.graph })),
      shots: p.shots,
    });
    expect(f.project.codexLabels).toEqual({ title: "海图志", custom: "名词" });
    const r = importScript(JSON.parse(JSON.stringify(f)));
    expect(r.ok && r.info.codexLabels).toEqual({ title: "海图志", custom: "名词" });
  });

  it("id 可省:实体、分镜、剧情流、拍、选择卡、选项自动生成;实体按名称解析", () => {
    const f = JSON.parse(JSON.stringify(fileOf(sample())));
    delete f.codex[0].id;
    delete f.storylines[0].id;
    delete f.shots[0].choices[0].id;
    delete f.shots[0].choices[0].options[1].id;
    let n = 0;
    const r = importScript(f, { newId: (p) => `${p}_${++n}` });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const nemo = r.project.codex.find((c) => c.name === "尼摩")!;
    expect(nemo.id).toMatch(/^ent_\d+$/);
    expect(r.project.variables[0]!.entity).toBe(nemo.id);
    expect(r.project.storylines[0]!.id).toMatch(/^line_\d+$/);
    expect(r.project.shots[0]!.choices[0]!.id).toMatch(/^card_\d+$/);
    expect(r.project.shots[0]!.choices[0]!.options[0]!.effects[0]!.entity).toBe(nemo.id);
  });

  it("任何一处错误都不产出结果,逐条给出文件位置", () => {
    const f = JSON.parse(JSON.stringify(fileOf(sample())));
    f.shots[0].beats[0].shotSize = "超远景";
    f.shots[1].id = "deck";
    const r = importScript(f);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toContainEqual({ path: "shots[1].id", message: '分镜 id "deck" 重复' });

    const g = JSON.parse(JSON.stringify(fileOf(sample())));
    g.shots[0].beats[0].shotSize = "超远景";
    g.project.variables[1].type = "date";
    const r2 = importScript(g);
    expect(r2.ok).toBe(false);
    if (r2.ok) return;
    expect(r2.issues.map((i) => i.path)).toEqual(expect.arrayContaining(["shots[0].beats[0].shotSize", "project.variables[1].type"]));

    const h = JSON.parse(JSON.stringify(fileOf(sample())));
    h.shots[0].choices[0].options[0].goto = "nowhere";
    const r3 = importScript(h);
    expect(r3.ok).toBe(false);
    if (r3.ok) return;
    expect(r3.issues.some((i) => i.message.includes("nowhere"))).toBe(true);
  });

  it("格式头不对直接拒绝", () => {
    expect(importScript({ format: "other", schemaVersion: 1, project: { title: "x" } })).toMatchObject({ ok: false });
    expect(importScript({ format: SCRIPT_FORMAT, schemaVersion: 3, project: { title: "x" } })).toMatchObject({ ok: false });
  });

  it("升级之前导出的文件(schemaVersion 1)不再能导入,说明要从作品重新导出", () => {
    const old = { ...JSON.parse(JSON.stringify(fileOf(sample()))), schemaVersion: 1 };
    const r = importScript(old);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toEqual([{ path: "schemaVersion", message: expect.stringContaining("重新导出") }]);
  });

  it("不属于目标作品的资产引用去掉并警告", () => {
    const r = importScript(JSON.parse(JSON.stringify(fileOf(sample()))), { knownAssetIds: new Set(["a-1"]) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.codex[0]!.visual.slots).toHaveLength(1);
    expect(r.project.shots[0]!.beats[0]!.dialogue[0]!.voice).toBeUndefined();
    expect(r.warnings).toEqual([{ path: "shots[0].beats[0].dialogue[0].voice", message: "资产 v-1 不在这个作品里,已去掉引用" }]);
  });

  it("画布板(第 2A 期)随剧本往返:实体写名称;素材不属于目标作品时连同连线去掉;提示词指纹去掉;没有这一段时为空", () => {
    const src = sample();
    const hash = { beat: "h1", style: "h2", entities: "h3" };
    const board = {
      nodes: [
        { id: "node_up", kind: "image" as const, asset: { assetId: "a-up" } },
        { id: "node_ai", kind: "imageAi" as const, owner: { beatId: "b1", when: "start" as const }, picked: { assetId: "a-ai" }, refs: [{ entity: "nemo" }], refsRemoved: ["sea"],
          prompt: { src: "ai" as const, text: "@尼摩 在甲板上", sourceHash: hash, writtenAt: "t" } },
      ],
      beats: [{ beatId: "b1", first: { node: "node_ai" }, refs: [{ node: "node_up" }, { entity: "sea", slot: "night" }] }],
    };
    const f = fileOf(src, [{ shot: "deck", board }]);
    expect(f.boards![0]!.board.nodes[1]).toMatchObject({ refs: [{ entity: "尼摩" }], refsRemoved: ["海"] });
    expect(f.boards![0]!.board.beats[0]!.refs![1]).toEqual({ entity: "海", slot: "night" });

    const r = importScript(JSON.parse(JSON.stringify(f)), { knownAssetIds: new Set(["a-1", "v-1", "a-ai"]) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // 上传的图不属于这个作品:节点和接它的线一起去掉;指纹去掉
    expect(r.boards).toEqual([
      {
        shot: "deck",
        board: {
          nodes: [{ id: "node_ai", kind: "imageAi", owner: { beatId: "b1", when: "start" }, picked: { assetId: "a-ai" }, refs: [{ entity: "nemo" }], refsRemoved: ["sea"], prompt: { src: "ai", text: "@尼摩 在甲板上", writtenAt: "t" } }],
          beats: [{ beatId: "b1", first: { node: "node_ai" }, refs: [{ entity: "sea", slot: "night" }] }],
        },
      },
    ]);
    expect(r.warnings).toContainEqual({ path: "boards[0].board.nodes[0].asset", message: "资产 a-up 不在这个作品里,已去掉引用" });

    // 没有这一段:清空
    const plain = importScript(JSON.parse(JSON.stringify(fileOf(src))));
    expect(plain.ok && plain.boards).toEqual([]);
  });

  it("拍上的视频提示词随剧本往返,导入时去掉指纹", () => {
    const src = sample();
    const vp = { src: "ai" as const, text: "镜头缓缓推近尼摩", sourceHash: { beat: "h1", style: "h2", entities: "h3" }, writtenAt: "t" };
    src.shots[0]!.beats[0]!.videoprompt = vp;
    const f = fileOf(src);
    expect(f.shots[0]!.beats[0]!.videoprompt).toEqual(vp);
    const r = importScript(JSON.parse(JSON.stringify(f)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.shots[0]!.beats[0]!.videoprompt).toEqual({ src: "ai", text: "镜头缓缓推近尼摩", writtenAt: "t" });
  });

  it("画布板:分镜不在文件里、同一镜两条、引用了不存在的拍、结构不对,都整体不受理并给出位置", () => {
    const f = JSON.parse(JSON.stringify(fileOf(sample()))) as ScriptFile & { boards: unknown[] };
    f.boards = [
      { shot: "nowhere", board: { nodes: [], beats: [] } },
      { shot: "with", board: { nodes: [], beats: [{ beatId: "with_b", prefer: "refs" }] } },
      { shot: "with", board: { nodes: [], beats: [] } },
      { shot: "away", board: { nodes: [], beats: [{ beatId: "ghost", prefer: "refs" }] } },
      { shot: "deck", board: { nodes: [{ id: "x", kind: "imageAi", count: 99 }], beats: [] } },
    ];
    const r = importScript(f);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.map((i) => i.path)).toEqual(["boards[4].board.nodes[0].count", "boards[0].shot", "boards[2].shot", "boards[3].board.beats[0].beatId"]);
  });

  it("名称重复的实体导出时写 id;导入时用名称引用会报歧义", () => {
    const p = sample();
    p.codex.push({ ...p.codex[1]!, id: "nemo_scene", name: "尼摩" });
    const f = fileOf(p);
    expect(f.project.variables[0]!.entity).toBe("nemo");
    expect(importScript(JSON.parse(JSON.stringify(f))).ok).toBe(true);

    const bad = JSON.parse(JSON.stringify(f));
    bad.project.variables[0].entity = "尼摩";
    const r = importScript(bad);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues[0]!.message).toContain("有多个实体叫「尼摩」");
  });

  it("语言设置与译文(ADR-074)随剧本往返;素材版本的资产不属于目标作品时去掉;旧文件没有译文段", () => {
    const src = sample();
    const base = fileOf(src);
    expect(base.localizations).toBeUndefined();
    const old = importScript(JSON.parse(JSON.stringify(base)));
    expect(old.ok && old.localizations).toBeUndefined();

    const file = JSON.parse(
      JSON.stringify({
        ...base,
        project: { ...base.project, languages: { source: "zh", targets: [{ lang: "en", live: true }, { lang: "fr", live: false }] } },
        localizations: [
          { lang: "en", key: "entity/nemo/name", kind: "text", value: "Nemo", source: "尼摩", origin: "ai", reviewed: false },
          { lang: "en", key: "asset/a-1", kind: "media", value: "a-2" },
          { lang: "en", key: "asset/a-1", kind: "media", value: "a-9" },
          { lang: "en", key: "voice/nemo", kind: "voice", value: "minimax:English_Trustworth_Man" },
          { lang: "en", key: "shot/s1/beat/b1/line/0", kind: "text", value: "Hi.", voice: { asset: { assetId: "v-1" }, text: "Hi." } },
          { lang: "en", key: "shot/s1/beat/b1/line/1", kind: "text", value: "Go.", voice: { asset: { assetId: "v-9" }, text: "Go." } },
        ],
      }),
    );
    const r = importScript(file, { knownAssetIds: new Set(["a-1", "a-2", "v-1"]) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.info.languages).toEqual({ source: "zh", targets: [{ lang: "en", live: true }] });
    expect(r.localizations).toEqual([
      { lang: "en", key: "entity/nemo/name", kind: "text", value: "Nemo", source: "尼摩", origin: "ai", reviewed: false },
      { lang: "en", key: "asset/a-1", kind: "media", value: "a-2" },
      { lang: "en", key: "voice/nemo", kind: "voice", value: "minimax:English_Trustworth_Man" },
      { lang: "en", key: "shot/s1/beat/b1/line/0", kind: "text", value: "Hi.", voice: { asset: { assetId: "v-1" }, text: "Hi." } },
      { lang: "en", key: "shot/s1/beat/b1/line/1", kind: "text", value: "Go." },
    ]);
    expect(r.warnings).toEqual([
      { path: "project.languages", message: "有暂不支持的语言,已去掉" },
      { path: "localizations[2].value", message: "资产 a-9 不在这个作品里,已去掉引用" },
      { path: "localizations[5].voice", message: "资产 v-9 不在这个作品里,已去掉引用" },
    ]);

    const bad = JSON.parse(JSON.stringify(file));
    bad.project.languages = { source: 1 };
    const b = importScript(bad);
    expect(b.ok && b.info.languages).toBeUndefined();
    expect(b.ok && b.warnings).toContainEqual({ path: "project.languages", message: "语言设置格式不对,已忽略" });

    const wrong = JSON.parse(JSON.stringify(file));
    wrong.localizations[0].lang = "English";
    expect(importScript(wrong)).toMatchObject({ ok: false });
  });
});
