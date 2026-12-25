import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntityDraft, type DraftDeps, type DraftServer } from "./entity-draft";

/** 一个假的服务端:版本号对不上就拒绝,存上就加一 */
function setup(fields: Record<string, unknown> = { name: "陈默", profile: "旧简介" }) {
  let server: DraftServer = { revision: 1, fields };
  const saves: Array<{ revision: number; patch: Record<string, unknown> }> = [];
  let fail: Error | null = null;
  let gate: Promise<void> | null = null;
  class Stale extends Error {}
  const deps: DraftDeps = {
    save: async (revision, changed, value) => {
      const patch = Object.fromEntries(changed.map((f) => [f, value(f)]));
      await gate;
      if (fail) throw fail;
      if (revision !== server.revision) throw new Stale("内容已经在别处改过");
      saves.push({ revision, patch });
      const clean = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));
      server = { revision: revision + 1, fields: { ...server.fields, ...clean } };
      return server;
    },
    reload: async () => server,
    same: (_f, a, b) => (typeof a === "string" && typeof b === "string" ? a.trim() === b.trim() : a === b),
    invalid: (f, v) => (f === "name" && !String(v).trim() ? "名字不能空着" : null),
    isStale: (e) => e instanceof Stale,
    canRetry: () => true,
  };
  const draft = new EntityDraft(server, deps, 900);
  return {
    draft,
    saves,
    get server() { return server; },
    /** 别处改了 */
    elsewhere: (patch: Record<string, unknown>) => { server = { revision: server.revision + 1, fields: { ...server.fields, ...patch } }; },
    failWith: (e: Error | null) => { fail = e; },
    hold: () => { let open!: () => void; gate = new Promise((r) => { open = () => { gate = null; r(); }; }); return open; },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("页面上直接改、自动保存", () => {
  it("停手以后存一次,只带改过的字段;存完显示的还是打的原文", async () => {
    const t = setup();
    t.draft.set("profile", "新");
    t.draft.set("profile", "新简介 ");
    expect(t.draft.status).toBe("pending");
    await vi.advanceTimersByTimeAsync(899);
    expect(t.saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.saves).toEqual([{ revision: 1, patch: { profile: "新简介 " } }]);
    expect(t.draft.status).toBe("saved");
    // 服务端去掉了结尾的空格,框里还在,接着打不会粘在一起
    expect(t.server.fields.profile).toBe("新简介");
    expect(t.draft.value("profile")).toBe("新简介 ");
  });

  it("改回原样就不存", async () => {
    const t = setup();
    t.draft.set("name", "陈");
    t.draft.set("name", "陈默");
    expect(t.draft.dirty).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.saves).toHaveLength(0);
  });

  it("存着的时候接着改,存完再存一次", async () => {
    const t = setup();
    const open = t.hold();
    t.draft.set("profile", "一");
    await vi.advanceTimersByTimeAsync(900);
    expect(t.draft.status).toBe("saving");
    t.draft.set("profile", "一二");
    open();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.draft.value("profile")).toBe("一二");
    expect(t.draft.status).toBe("pending");
    await vi.advanceTimersByTimeAsync(900);
    expect(t.saves.map((s) => s.patch.profile)).toEqual(["一", "一二"]);
    expect(t.draft.status).toBe("saved");
  });

  it("别处改了别的字段:取最新的再存,两边都留下", async () => {
    const t = setup();
    t.elsewhere({ name: "陈沉" });
    t.draft.set("profile", "新简介");
    expect(await t.draft.flush()).toBe(true);
    expect(t.server.fields).toEqual({ name: "陈沉", profile: "新简介" });
    expect(t.draft.value("name")).toBe("陈沉");
  });

  it("同一个字段两边都改过:不覆盖,让创作者选;别的字段照样存上", async () => {
    const t = setup();
    t.elsewhere({ profile: "小秘书写的" });
    t.draft.set("profile", "我写的");
    t.draft.set("name", "陈沉");
    expect(await t.draft.flush()).toBe(false);
    expect(t.server.fields).toEqual({ name: "陈沉", profile: "小秘书写的" });
    expect(t.draft.conflicts).toEqual([{ field: "profile", mine: "我写的", theirs: "小秘书写的" }]);
    expect(t.draft.value("profile")).toBe("我写的");
    t.draft.keepMine("profile");
    await vi.advanceTimersByTimeAsync(0);
    expect(t.server.fields.profile).toBe("我写的");
    expect(t.draft.conflicts).toEqual([]);
  });

  it("刷新列表时发现两边都改过,也要问;选别处的就换成别处的", async () => {
    const t = setup();
    t.draft.set("profile", "我写的");
    t.elsewhere({ profile: "小秘书写的" });
    t.draft.sync(t.server);
    expect(t.draft.conflicts).toHaveLength(1);
    t.draft.takeTheirs("profile");
    expect(t.draft.value("profile")).toBe("小秘书写的");
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.saves).toHaveLength(0);
  });

  it("存着的时候列表刷新带回了刚提交的值,不算冲突", async () => {
    const t = setup();
    const open = t.hold();
    t.draft.set("profile", "一");
    await vi.advanceTimersByTimeAsync(900);
    t.draft.set("profile", "一二");
    t.draft.sync({ revision: 2, fields: { name: "陈默", profile: "一" } });
    expect(t.draft.conflicts).toEqual([]);
    open();
    await vi.advanceTimersByTimeAsync(0);
    await t.draft.flush();
    expect(t.draft.conflicts).toEqual([]);
  });

  it("旧的列表晚到,不会把新内容换回去", () => {
    const t = setup();
    t.draft.sync({ revision: 3, fields: { name: "陈默", profile: "新" } });
    t.draft.sync({ revision: 2, fields: { name: "陈默", profile: "旧" } });
    expect(t.draft.value("profile")).toBe("新");
  });

  it("不合规的不存,离开时退回;别的字段照样存", async () => {
    const t = setup();
    t.draft.set("name", " ");
    t.draft.set("profile", "新简介");
    expect(t.draft.problem("name")).toBe("名字不能空着");
    await vi.advanceTimersByTimeAsync(900);
    expect(t.server.fields).toEqual({ name: "陈默", profile: "新简介" });
    expect(t.draft.dirty).toBe(true);
    t.draft.revert("name");
    expect(t.draft.value("name")).toBe("陈默");
    expect(t.draft.dirty).toBe(false);
  });

  it("没存上时说原因,过一会儿自己再试", async () => {
    const t = setup();
    t.failWith(new Error("网络断了"));
    t.draft.set("profile", "新简介");
    expect(await t.draft.flush()).toBe(false);
    expect([t.draft.status, t.draft.error]).toEqual(["failed", "网络断了"]);
    t.failWith(null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.draft.status).toBe("saved");
    expect(t.server.fields.profile).toBe("新简介");
  });

  it("换图排在保存后面,用存完以后的版本号;撞上别处的改动就取最新的再做", async () => {
    const t = setup();
    const seen: number[] = [];
    t.draft.set("profile", "新简介");
    const saved = t.draft.flush();
    const picked = t.draft.run(async (revision) => {
      seen.push(revision);
      return t.draft["deps"].save(revision, ["image"], () => "b.png");
    });
    await Promise.all([saved, picked]);
    expect(seen).toEqual([2]);
    t.elsewhere({ name: "陈沉" });
    await t.draft.run(async (revision) => { seen.push(revision); return t.draft["deps"].save(revision, ["image"], () => "c.png"); });
    expect(seen).toEqual([2, 3, 4]);
    expect(t.server.fields).toMatchObject({ name: "陈沉", image: "c.png" });
  });
});
