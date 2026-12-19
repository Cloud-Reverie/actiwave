import { describe, expect, it } from "vitest";
import {
  convertLegacyContext,
  legacyCostTable,
  legacyScope,
  planModelKeys,
  rewriteBoardModels,
  rewriteGenDefaults,
  swapModelId,
} from "./ai-models";

const none = {
  price_prompt_milli: null, price_completion_milli: null, price_per_image_milli: null, price_per_call_milli: null,
  price_video_6_milli: null, price_video_10_milli: null, video_pricing: null,
};

describe("旧价格字段 → 价目表(微元)", () => {
  it("文本:每千 token 的毫元换成每百万 token 的微元;缺一个价就不搬", () => {
    expect(legacyCostTable({ ...none, modality: "chat", price_prompt_milli: 2, price_completion_milli: 8 }))
      .toEqual([{ unit: "input_mtok", price: 2_000_000 }, { unit: "output_mtok", price: 8_000_000 }]);
    expect(legacyCostTable({ ...none, modality: "chat", price_prompt_milli: 2 })).toBeNull();
  });

  it("视频:按分辨率的每秒、每百万 token;6/10 秒两档;只有按次价的两档同价", () => {
    expect(legacyCostTable({ ...none, modality: "video", video_pricing: { unit: "second", rates: { "768P": 500 } } }))
      .toEqual([{ unit: "second", tiers: { "768P": 500_000 } }]);
    expect(legacyCostTable({ ...none, modality: "video", video_pricing: { unit: "mtoken", rates: { "720p": 49000 } } }))
      .toEqual([{ unit: "video_mtok", tiers: { "720p": 49_000_000 } }]);
    expect(legacyCostTable({ ...none, modality: "video", price_video_6_milli: 2000 })).toEqual([{ unit: "clip", tiers: { "6s": 2_000_000 } }]);
    expect(legacyCostTable({ ...none, modality: "video", price_per_call_milli: 900 })).toEqual([{ unit: "clip", tiers: { "6s": 900_000, "10s": 900_000 } }]);
    expect(legacyCostTable({ ...none, modality: "video" })).toBeNull();
  });

  it("配音按千字符(存在输入价)或按次;图片按张", () => {
    expect(legacyCostTable({ ...none, modality: "audio", price_prompt_milli: 350 })).toEqual([{ unit: "kchar", price: 350_000 }]);
    expect(legacyCostTable({ ...none, modality: "audio", price_per_call_milli: 10 })).toEqual([{ unit: "call", price: 10_000 }]);
    expect(legacyCostTable({ ...none, modality: "image", price_per_image_milli: 170 })).toEqual([{ unit: "image", price: 170_000 }]);
    expect(legacyCostTable({ ...none, modality: "image" })).toBeNull();
  });
});

describe("模型标识", () => {
  it("默认是上游模型名;同一个上游模型在几个渠道上都有时加渠道名;撞了加序号", () => {
    const keys = planModelKeys([
      { id: "a", upstream: "MiniMax-M3", channelName: "MiniMax" },
      { id: "b", upstream: "MiniMax-M3", channelName: "JDO 网关" },
      { id: "c", upstream: "doubao-seedance-2-5-260628", channelName: "JDO" },
      { id: "d", upstream: "deepseek_v3.2", channelName: "JDO" },
      { id: "e", upstream: "deepseek-v3.2", channelName: "JDO" },
      { id: "f", upstream: "!!!", channelName: "X" },
    ]);
    expect(Object.fromEntries(keys)).toEqual({
      a: "minimax-m3-minimax", b: "minimax-m3-jdo", c: "doubao-seedance-2-5-260628", d: "deepseek-v3-2-jdo", e: "deepseek-v3-2-jdo-2", f: "model",
    });
  });

  it("开放范围:停用的下线;能力表认识的视频、图片和开了创作者可选的文本给创作者;其余技能内部", () => {
    expect(legacyScope({ modality: "video", enabled: false, creator_selectable: false, model: "MiniMax-Hailuo-2.3" }, "minimax")).toBe("offline");
    expect(legacyScope({ modality: "video", enabled: true, creator_selectable: false, model: "MiniMax-Hailuo-2.3" }, "minimax")).toBe("creator");
    expect(legacyScope({ modality: "video", enabled: true, creator_selectable: false, model: "unknown-video" }, "aicloud")).toBe("internal");
    expect(legacyScope({ modality: "chat", enabled: true, creator_selectable: true, model: "x" }, "minimax")).toBe("creator");
    expect(legacyScope({ modality: "chat", enabled: true, creator_selectable: false, model: "x" }, "minimax")).toBe("internal");
    expect(legacyScope({ modality: "audio", enabled: true, creator_selectable: true, model: "speech-2.6-hd" }, "minimax")).toBe("internal");
  });
});

describe("旧形状的冻结上下文", () => {
  it("按模型的模态转价目;模型已经不在时按字段猜;新形状原样返回", () => {
    const old = { providerType: "minimax", baseUrl: "https://x", model: "speech-2.6-hd", pricePromptMilli: 350, pricePerImageMilli: null, pricePerCallMilli: null, priceVersion: "v" };
    expect(convertLegacyContext(old, { channelId: "c", modelKey: null })).toMatchObject({
      protocol: "minimax", baseUrl: "https://x", upstream: "speech-2.6-hd", modelKey: "", channelId: "c", currency: "CNY", cost: [{ unit: "kchar", price: 350_000 }],
    });
    const chat = { ...old, model: "m", priceCompletionMilli: 8, pricePromptMilli: 1 };
    expect(convertLegacyContext(chat, { channelId: "c", modelKey: "m" }).cost).toEqual([{ unit: "input_mtok", price: 1_000_000 }, { unit: "output_mtok", price: 8_000_000 }]);
    const fresh = { protocol: "mock", upstream: "m" };
    expect(convertLegacyContext(fresh, { channelId: null, modelKey: null })).toBe(fresh);
  });
});

describe("作品里的模型选择", () => {
  const keyOf = new Map([["id-video", "minimax-h3"], ["id-image", "minimax-h3-image"]]);

  it("swapModelId:认得的换成标识,认不出的去掉,没有的原样返回", () => {
    expect(swapModelId({ modelId: "id-video", a: 1 }, keyOf)).toEqual({ value: { a: 1, modelKey: "minimax-h3" }, mapped: 1, dropped: 0 });
    expect(swapModelId({ modelId: "gone", a: 1 }, keyOf)).toEqual({ value: { a: 1 }, mapped: 0, dropped: 1 });
    const o = { a: 1 };
    expect(swapModelId(o, keyOf).value).toBe(o);
  });

  it("画布板:节点和拍上的模型换成标识;拍上认不出的整条 gen 去掉,只剩拍 id 的条目去掉;没要改的返回同一个对象", () => {
    const board = {
      nodes: [{ id: "n1", kind: "imageAi", modelId: "id-image" }, { id: "n2", kind: "imageAi", modelId: "gone" }, { id: "n3", kind: "image" }],
      beats: [
        { beatId: "b1", gen: { modelId: "id-video", resolution: "2K" } },
        { beatId: "b2", first: { node: "n1" }, gen: { modelId: "gone", resolution: "1080p" } },
        { beatId: "b3", gen: { modelId: "gone" } },
        { beatId: "b4", gen: { resolution: "720p" } },
      ],
    };
    const r = rewriteBoardModels(board, keyOf);
    expect(r).toEqual({
      board: {
        nodes: [{ id: "n1", kind: "imageAi", modelKey: "minimax-h3-image" }, { id: "n2", kind: "imageAi" }, { id: "n3", kind: "image" }],
        beats: [
          { beatId: "b1", gen: { modelKey: "minimax-h3", resolution: "2K" } },
          { beatId: "b2", first: { node: "n1" } },
          { beatId: "b4", gen: { resolution: "720p" } },
        ],
      },
      mapped: 2, dropped: 3,
    });
    expect(board.nodes[0]).toHaveProperty("modelId");
    const again = rewriteBoardModels(r.board, keyOf);
    expect(again).toEqual({ board: r.board, mapped: 0, dropped: 0 });
    expect(again.board).toBe(r.board);
  });

  it("作品生成默认:两个模型都换成标识,认不出的去掉,其余项不动", () => {
    expect(rewriteGenDefaults({ videoModelId: "id-video", resolution: "2K", promptModelId: "gone" }, keyOf))
      .toEqual({ value: { resolution: "2K", videoModelKey: "minimax-h3" }, changed: true, dropped: 1 });
    const plain = { resolution: "2K" };
    expect(rewriteGenDefaults(plain, keyOf)).toEqual({ value: plain, changed: false, dropped: 0 });
  });
});
