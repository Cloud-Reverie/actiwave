import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { fill } from "./project-prefetch";

describe("fill （作品内页面预取）", () => {
  it("缓存里没有时取数并写入缓存", async () => {
    const qc = new QueryClient();
    const queryFn = vi.fn(async () => ({ v: 1 }));
    await fill(qc, { queryKey: ["p", "1"], queryFn });
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(qc.getQueryData(["p", "1"])).toEqual({ v: 1 });
  });

  it("已有数据（哪怕已过期）一律不重取，编辑器里的未保存编辑不会被盖掉", async () => {
    const qc = new QueryClient();
    qc.setQueryData(["p", "1"], { v: "local" }, { updatedAt: 0 });
    const queryFn = vi.fn(async () => ({ v: "server" }));
    await fill(qc, { queryKey: ["p", "1"], queryFn });
    expect(queryFn).not.toHaveBeenCalled();
    expect(qc.getQueryData(["p", "1"])).toEqual({ v: "local" });
  });

  it("取数失败时删掉空查询，页面挂载时照常自己取而不是先显示预取留下的错误", async () => {
    const qc = new QueryClient();
    const result = await fill(qc, {
      queryKey: ["p", "2"],
      queryFn: async () => {
        throw new Error("offline");
      },
    });
    expect(result).toBeUndefined();
    expect(qc.getQueryCache().find({ queryKey: ["p", "2"], exact: true })).toBeUndefined();
  });
});
