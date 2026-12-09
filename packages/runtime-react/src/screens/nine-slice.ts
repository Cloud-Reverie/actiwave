import type { CSSProperties } from "react";

/**
 * 位图九宫格（纹样包的铭牌、面板边框、进度条轨道等，ADR-072 补充）的统一画法：
 * 只用 border-image，边框宽度本身为 0，切片的显示宽度放在 border-image-width 里。
 * 这样位图边框永远不会把元素撑大——元素比两端切片之和还小时，浏览器按比例缩小四边（CSS 规范的 border-image-width 缩放规则），
 * 图仍然贴着元素的边，不会溢出到相邻的界面上。所有位图边框都走这里，不要再直接写 borderWidth。
 */
export function nineSlice({ url, slice, width, fill = false, repeat = "stretch" }: {
  url: string;
  /** 位图里的切片（像素），上、右、下、左 */
  slice: [number, number, number, number];
  /** 显示宽度（CSS 像素），上、右、下、左 */
  width: [number, number, number, number];
  /** 是否画中间那块 */
  fill?: boolean;
  /** 边的铺法：一个值或「上下 左右」两个值 */
  repeat?: string;
}): CSSProperties {
  const px = (n: number) => (n === 0 ? "0" : `${Math.round(n * 10) / 10}px`);
  return {
    boxSizing: "border-box",
    borderStyle: "solid",
    borderColor: "transparent",
    borderWidth: 0,
    borderImageSource: `url("${url}")`,
    borderImageSlice: `${slice.join(" ")}${fill ? " fill" : ""}`,
    borderImageWidth: width.map(px).join(" "),
    borderImageRepeat: repeat,
  };
}
