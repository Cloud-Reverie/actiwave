import { describe, expect, it } from "vitest";
import { Project, blankGraph, deadEnds, graphSaveIssues, lineShotOrder, shotLeads, storyShotOrder, playProblems, problemText, validateGraph, validateProject, type Project as ProjectT } from "./index";

const beat = (id: string, description = "雨落在站台上。") => ({ id, durationMs: 4000, description, shotSize: "中景", dialogue: [] });
const choice = (id: string, options: object[]) => ({ id, anchorBeat: "b1", narration: "", options: options.map((o, i) => ({ id: `${id}_${i}`, label: `选项${i + 1}`, effects: [], ...o })) });

function work(patch: Partial<Record<keyof ProjectT, unknown>> = {}): ProjectT {
  return Project.parse({
    schemaVersion: 1,
    meta: { title: "零点包裹", tags: [] },
    premise: "",
    style: { prompt: "" },
    variables: [],
    codex: [{ id: "chen", type: "character", name: "陈默", visual: { prompt: "", slots: [] } }],
    storylines: [{
      id: "main", title: "主线",
      graph: {
        nodes: [{ id: "start", kind: "start" }, { id: "n1", kind: "shot", shot: "note" }, { id: "n2", kind: "shot", shot: "tenth" }, { id: "n3", kind: "ending", shot: "name" }],
        edges: [{ from: "start", to: "n1" }, { from: "n1", to: "n2" }, { from: "n2", to: "n3" }],
      },
    }],
    shots: [
      { id: "note", title: "字条", beats: [beat("b1")] },
      { id: "tenth", title: "第十只", beats: [beat("b1")] },
      { id: "name", title: "她的名字", beats: [beat("b1")] },
    ],
    ...patch,
  });
}
const line = (edges: object[], nodes?: object[]) => [{ id: "main", title: "主线", graph: { nodes: nodes ?? work().storylines[0]!.graph.nodes, edges } }];
const told = (project: ProjectT) => playProblems(validateProject(project), project);

describe("试玩前要改的地方", () => {
  it("写完整的作品没有问题", () => {
    expect(told(work())).toEqual([]);
  });

  it("走到头却没有下一镜:点名那一镜,点过去是剧情图上的那张卡", () => {
    const w = work({ storylines: line([{ from: "start", to: "n1" }, { from: "n1", to: "n2" }]) });
    expect(deadEnds(w)).toEqual([
      { title: "「第十只」后面断了", detail: "玩到这里没有下一镜，也没有结局。", action: "去接上", target: { kind: "graph", storyline: "main", node: "n2" } },
    ]);
  });

  it("有选项没写去哪一镜:点名那个选项,点过去打开那张选择卡;有连线兜底的不算", () => {
    const shots = work().shots.map((s) => (s.id === "note" ? { ...s, choices: [choice("c1", [{ label: "撕开封口", goto: "tenth" }, { label: "先拍下字条" }])] } : s));
    const w = work({ shots, storylines: line([{ from: "start", to: "n1" }, { from: "n2", to: "n3" }]) });
    expect(deadEnds(w)).toEqual([
      { title: "「字条」有个选项没接好", detail: "选「先拍下字条」以后，没有写接着去哪一镜。", action: "去选下一镜", target: { kind: "shot", shot: "note", storyline: "main", ref: "choice:c1" } },
    ]);
    expect(deadEnds(work({ shots }))).toEqual([]);
  });

  it("走不到的分镜不报;开头没接上、还没有分镜各说各的", () => {
    expect(deadEnds(work({ storylines: line([]) })).map((p) => p.title)).toEqual(["「主线」的开头还没接到分镜"]);
    expect(deadEnds({ storylines: [{ id: "main", title: "主线", graph: blankGraph() }], shots: [] })).toEqual([
      { title: "「主线」还没有分镜", detail: "先加第一个分镜，写上几拍画面和对白，就能试玩了。", action: "去加分镜", target: { kind: "graph", storyline: "main", node: "start" } },
    ]);
  });

  it("校验结果写成人话:没有的设定、断掉的跳转、没有的变量、多条线没有主角", () => {
    const w = work({
      shots: work().shots.map((s) => (s.id === "note"
        ? { ...s, beats: [beat("b1", "@陈默 拿起 @旧包裹")], choices: [choice("c1", [{ label: "撕开封口", goto: "gone" }, { label: "先拍下字条", goto: "tenth", effects: [{ key: "clue", op: "add", value: 1 }] }])] }
        : s)),
      storylines: [...line([{ from: "start", to: "n1" }, { from: "n1", to: "n2" }, { from: "n2", to: "n3" }]), { id: "side", title: "支线", graph: blankGraph() }],
    });
    const list = told(w);
    expect(list).toContainEqual({ title: "「字条」第 1 拍提到了一个还没有的设定", detail: "「人物与场景」里没有「旧包裹」。先去建一个，或者把这里的 @旧包裹 改掉。", action: "去改这里", target: { kind: "shot", shot: "note", ref: "beat:b1" } });
    expect(list).toContainEqual({ title: "「字条」有个选项没接好", detail: "选「撕开封口」以后要去的那一镜，已经不在这条剧情线上了。", action: "去选下一镜", target: { kind: "shot", shot: "note", storyline: "main", ref: "choice:c1" } });
    expect(list).toContainEqual({ title: "「字条」用到了一个还没有的变量", detail: "「clue」已经删掉或者改名了。换一个变量，或者去掉这一条。", action: "去改这里", target: { kind: "shot", shot: "note", storyline: "main", ref: "choice:c1" } });
    expect(list).toContainEqual({ title: "还没写每条剧情线由谁来玩", detail: "有两条以上的剧情线时，要给每条线配一位主角，玩家开场先选人。", action: "去配主角", target: { kind: "structure" } });
    expect(list).toContainEqual({ title: "「支线」还没有结局", detail: "至少要有一个结局，故事才有地方停下来。", action: "去加结局", target: { kind: "graph", storyline: "side" } });
    // 给创作者看的话里不出现标识和路径
    for (const p of list) expect(`${p.title}${p.detail}`).not.toMatch(/storylines\.|shots\.|node|slug|"/);
  });

  it("没有专门写法的规则:说清在哪,原来的说明里标识换成名字", () => {
    const shots = work().shots.map((s) => (s.id === "name" ? { ...s, ending: { hintShot: "name" } } : s));
    expect(told(work({ shots }))).toEqual([{ title: "「她的名字」有一处要改", detail: "关键选择所在分镜不能是结局自己", action: "去看看", target: { kind: "shot", shot: "name" } }]);
  });

  it("连成一段话:超过三处只说前三处", () => {
    const p = { title: "甲", detail: "乙。", action: "", target: { kind: "structure" as const } };
    expect(problemText([p])).toBe("甲：乙。");
    expect(problemText([p, p, p, p, p])).toBe("甲：乙。 甲：乙。 甲：乙。 另外还有 2 处。");
  });
});

describe("没写完的剧情图存得下", () => {
  const ctx = { variables: [], shotIds: new Set(["a"]) };
  it("没有开头、没有结局不拦保存;两个开头、连到不存在的节点照旧拦", () => {
    expect(validateGraph(blankGraph(), ctx).map((i) => i.incomplete)).toEqual(["ending"]);
    expect(graphSaveIssues(blankGraph(), ctx)).toEqual([]);
    expect(graphSaveIssues({ nodes: [{ id: "n", kind: "shot", shot: "a" }], edges: [] }, ctx)).toEqual([]);
    expect(graphSaveIssues({ nodes: [{ id: "s1", kind: "start" }, { id: "s2", kind: "start" }], edges: [] }, ctx)).toHaveLength(1);
    expect(graphSaveIssues({ ...blankGraph(), edges: [{ from: "start", to: "gone" }] }, ctx)).toHaveLength(1);
  });
});

describe("分镜的剧情顺序", () => {
  const shot = (id: string) => ({ id, kind: "shot" as const, shot: id });
  const graph = {
    nodes: [shot("lost"), { id: "end", kind: "ending" as const, shot: "end" }, shot("b"), shot("a"), shot("c"), { id: "start", kind: "start" as const }],
    edges: [{ from: "start", to: "a" }, { from: "a", to: "end" }, { from: "a", to: "b" }],
  };
  it("从开始往后走,选项跳到的也算;结局在分镜后面,走不到的放最后", () => {
    expect(lineShotOrder(graph, (id) => (id === "b" ? ["c"] : []))).toEqual(["a", "b", "c", "end", "lost"]);
    expect(lineShotOrder(graph)).toEqual(["a", "b", "end", "lost", "c"]);
  });
  it("几条线依次排,共用的只算一次,不在线上的放最后,已经删掉的不出现", () => {
    const side = { nodes: [{ id: "start", kind: "start" as const }, shot("d"), shot("a"), shot("gone")], edges: [{ from: "start", to: "d" }, { from: "d", to: "a" }] };
    expect(storyShotOrder([graph, side], ["x", "a", "b", "c", "d", "end", "lost"])).toEqual(["a", "b", "end", "lost", "c", "d", "x"]);
  });
  it("从哪里走到这一镜:开头、接在谁后面、选了什么跳过来;没接进线的不在里面", () => {
    const leads = shotLeads([graph], (id) => (id === "b" ? [{ label: "撕开封口", goto: "c" }, { label: "先放着" }] : []));
    expect(leads.get("a")).toEqual({ start: true, ending: false, after: [], choices: [] });
    expect(leads.get("end")).toEqual({ start: false, ending: true, after: ["a"], choices: [] });
    expect(leads.get("c")).toEqual({ start: false, ending: false, after: [], choices: [{ from: "b", label: "撕开封口" }] });
    expect(leads.has("nowhere")).toBe(false);
  });
});
