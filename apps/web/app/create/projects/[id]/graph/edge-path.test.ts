import { describe, expect, it } from "vitest";
import { edgePath, type RoutingEnd, type RoutingRect } from "./edge-path";

/** 测试用卡矩形:graph 卡约 188×80 */
const rect = (x: number, y: number): RoutingRect => ({ x, y, w: 188, h: 80 });
const end = (x: number, y: number, side: RoutingEnd["side"], rx: number, ry: number): RoutingEnd => ({
  x,
  y,
  side,
  rect: rect(rx, ry),
});

/** 解析路径段:C 数量与各段控制点 */
function parse(path: string) {
  const parts = path.split("C");
  return {
    cubics: parts.length - 1,
    nums: path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [],
  };
}

// 同排两卡:源在右(546,404),目标在左(302,427)——线上真实布局
const levelSrc = end(546, 444, "l", 546, 404);
const levelDst = end(489, 450, "r", 302, 427);

describe("edgePath(选择线路由)", () => {
  it("上出上进:单段 U,控制点在两卡上方(弧带不穿卡)", () => {
    const p = edgePath(end(546, 404, "t", 546, 404), end(302, 427, "t", 302, 427))!;
    expect(parse(p).cubics).toBe(1);
    const nums = parse(p).nums;
    // 控制点 y 均高于(小于)两锚点 y
    expect(nums[3]).toBeLessThan(Math.min(404, 427));
    expect(nums[5]).toBeLessThan(Math.min(404, 427));
  });

  it("下出下进:单段 U,控制点在两卡下方", () => {
    const p = edgePath(end(546, 484, "b", 546, 404), end(302, 507, "b", 302, 427))!;
    expect(parse(p).cubics).toBe(1);
    const nums = parse(p).nums;
    expect(nums[3]).toBeGreaterThan(Math.max(484, 507));
    expect(nums[5]).toBeGreaterThan(Math.max(484, 507));
  });

  it("左出左进且两卡上下错开(投影不相交):单段 U,控制点在锚点左侧", () => {
    // 目标卡在下方一整行(竖直带不重叠)
    const p = edgePath(levelSrc, end(302, 700, "l", 302, 660))!;
    expect(parse(p).cubics).toBe(1);
    const nums = parse(p).nums;
    expect(nums[2]).toBeLessThan(546); // c1.x 在源锚左侧
    expect(nums[4]).toBeLessThan(302); // c2.x 在目标锚左侧
  });

  it("左出左进且同排(投影相交):两段绕环,走廊在卡缘之外", () => {
    const p = edgePath(levelSrc, end(302, 450, "l", 302, 427))!;
    const parsed = parse(p);
    expect(parsed.cubics).toBe(2);
    const nums = parsed.nums;
    // 走廊 y 不落在任一卡的竖直范围内(404..484 / 427..507)
    const cy = nums[5]!;
    expect(cy < Math.min(404, 427) || cy > Math.max(484, 507)).toBe(true);
  });

  it("右出右进同排:两段绕环", () => {
    const p = edgePath(end(302, 450, "r", 302, 427), end(546, 444, "r", 546, 404))!;
    expect(parse(p).cubics).toBe(2);
  });

  it("对峙回跳(左出右进)同排:两段绕环,水平出/水平入", () => {
    const p = edgePath(levelSrc, levelDst)!;
    const parsed = parse(p);
    expect(parsed.cubics).toBe(2);
    const nums = parsed.nums;
    // 出锚控制点在源锚左侧(左出),入锚控制点在目标锚右侧(右入)
    expect(nums[2]).toBeLessThan(546);
    expect(nums[8]).toBeGreaterThan(489);
  });

  it("绕环 G1 连续:seg1 末端切线与 seg2 始端切线同向(不出现折角)", () => {
    const p = edgePath(levelSrc, levelDst)!;
    const [, seg1, seg2] = p.split("C");
    const s1 = seg1!.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const s2 = seg2!.match(/-?\d+(\.\d+)?/g)!.map(Number);
    // seg1 末端切线方向 = p3 - c2;(sx,sy)→(c1x,c1y) 为始端
    const endDx = s1[4]! - s1[2]!;
    // seg2 始端切线方向 = c1 - p0
    const startDx = s2[0]! - s1[4]!;
    expect(endDx * startDx).toBeGreaterThan(0);
  });

  it("正向对进与垂直混搭(净空):返回 null(回落标准贝塞尔)", () => {
    // 夹具锚点必须落在卡的对应边缘(几何自洽):r 锚=右缘,b 锚=下缘;目标卡水平错开
    expect(edgePath(end(734, 444, "r", 546, 404), end(782, 444, "l", 782, 404))).toBeNull();
  });

  it("下出上进垂直反排(默认贝塞尔穿目标卡):从目标卡外侧绕行,不穿卡", () => {
    // 源卡在右下、目标卡在左上:下出上进的贝塞尔会扫过目标卡
    const src = end(546, 484, "b", 546, 404);
    const dst = end(396, 427, "t", 302, 427);
    const p = edgePath(src, dst)!;
    expect(p).not.toBeNull();
    const pts = p!.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const rects = [src.rect, dst.rect];
    const M = 10;
    for (let i = 2; i + 1 < pts.length; i += 2) {
      const x = pts[i]!;
      const y = pts[i + 1]!;
      if (Math.hypot(x - src.x, y - src.y) <= 48 || Math.hypot(x - dst.x, y - dst.y) <= 48) continue;
      for (const r of rects) {
        const inside = x > r.x - M && x < r.x + r.w + M && y > r.y - M && y < r.y + r.h + M;
        expect(inside, `点(${x},${y}) 落入卡矩形`).toBe(false);
      }
    }
  });

  it("右出下进且默认贝塞尔穿目标卡:走圆角绕行,采样不穿任何卡", () => {
    // 源卡右上(右缘锚),目标卡左下(底缘锚):右出下进的对角线扫过目标卡
    const src = end(734, 444, "r", 546, 404);
    const dst = end(396, 740, "b", 302, 660);
    const p = edgePath(src, dst)!;
    expect(p).not.toBeNull();
    // 采样路径,任一点不得落入两端卡矩形(膨胀 10px,锚点近旁豁免)
    const pts = p!.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const rects = [src.rect, dst.rect];
    const M = 10;
    for (let i = 2; i + 1 < pts.length; i += 2) {
      const x = pts[i]!;
      const y = pts[i + 1]!;
      if (Math.hypot(x - src.x, y - src.y) <= 48 || Math.hypot(x - dst.x, y - dst.y) <= 48) continue;
      for (const r of rects) {
        const inside = x > r.x - M && x < r.x + r.w + M && y > r.y - M && y < r.y + r.h + M;
        expect(inside, `点(${x},${y}) 落入卡矩形`).toBe(false);
      }
    }
  });

  it("右出左进且目标在源左侧(反向位置):90 度圆角绕行,采样不穿任何卡", () => {
    // 源=右卡从右缘出,目标=左卡从左缘入:默认贝塞尔会横穿两张卡,须绕行
    const src = end(734, 444, "r", 546, 404);
    const dst = end(302, 450, "l", 302, 427);
    const p = edgePath(src, dst)!;
    expect((p.match(/Q/g) ?? []).length).toBeGreaterThanOrEqual(3); // 至少 3 个圆角折点
    const pts = p!.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const rects = [src.rect, dst.rect];
    const M = 10;
    for (let i = 2; i + 1 < pts.length; i += 2) {
      const x = pts[i]!;
      const y = pts[i + 1]!;
      if (Math.hypot(x - src.x, y - src.y) <= 48 || Math.hypot(x - dst.x, y - dst.y) <= 48) continue;
      for (const r of rects) {
        const inside = x > r.x - M && x < r.x + r.w + M && y > r.y - M && y < r.y + r.h + M;
        expect(inside, `点(${x},${y}) 落入卡矩形`).toBe(false);
      }
    }
  });

  it("右出左进净空:返回 null", () => {
    // 源在左、目标在右(正向):null
    expect(edgePath(end(490, 450, "r", 302, 427), end(546, 444, "l", 546, 404))).toBeNull();
  });

  it("上出+左卡左入(垂直出水平入):竖腿在目标左缘外侧,不穿卡", () => {
    // 用户实报场景:上出左入,竖腿曾落在目标卡身内
    const src = end(715, -5, "t", 546, -5);
    const dst = end(295, 74, "l", 302, 24);
    const p = edgePath(src, dst)!;
    const pts = p!.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const rects = [src.rect, dst.rect];
    const M = 10;
    for (let i = 2; i + 1 < pts.length; i += 2) {
      const x = pts[i]!;
      const y = pts[i + 1]!;
      if (Math.hypot(x - src.x, y - src.y) <= 48 || Math.hypot(x - dst.x, y - dst.y) <= 48) continue;
      for (const r of rects) {
        const inside = x > r.x - M && x < r.x + r.w + M && y > r.y - M && y < r.y + r.h + M;
        expect(inside, `点(${x},${y}) 落入卡矩形`).toBe(false);
      }
    }
  });

  it("下出+左卡右入(垂直出水平入):不穿卡", () => {
    const src = end(715, 75, "b", 546, -5);
    const dst = end(535, 53, "r", 302, 24);
    const p = edgePath(src, dst)!;
    const pts = p!.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const rects = [src.rect, dst.rect];
    const M = 10;
    for (let i = 2; i + 1 < pts.length; i += 2) {
      const x = pts[i]!;
      const y = pts[i + 1]!;
      if (Math.hypot(x - src.x, y - src.y) <= 48 || Math.hypot(x - dst.x, y - dst.y) <= 48) continue;
      for (const r of rects) {
        const inside = x > r.x - M && x < r.x + r.w + M && y > r.y - M && y < r.y + r.h + M;
        expect(inside, `点(${x},${y}) 落入卡矩形`).toBe(false);
      }
    }
  });
});
