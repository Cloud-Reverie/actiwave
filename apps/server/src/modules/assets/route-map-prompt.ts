/**
 * 地图式选路页的底图(ADR-097):作品画风 + 故事 + 要去的那几处长什么样 + 作者补充。
 * 名字由播放器写在图上,所以图里不能有字;每一处旁边留一小块干净的地方放圆形标记。不调模型改写。
 */
import { clip, promptText } from "./backdrop-prompt";

/** 16:9,与播放器摆底图的比例一致(runtime-react 的 route-map.ts) */
export const ROUTE_MAP_SIZE = { width: 1536, height: 864 } as const;
export const ROUTE_MAP_PROMPT_GUARD = "这是一幅单一完整的地图,不是设定稿或拼图。画面里不能出现任何文字、字母、数字、图例、标签、水印,不画人物。";
const MAX_PLACES = 10;

export interface RouteMapPromptInput {
  title: string;
  synopsis?: string | null;
  stylePrompt?: string | null;
  /** 路线上的各处:章名,和这一章主要地点的样子 */
  places: Array<{ title: string; look?: string | null }>;
  note?: string | null;
}

export function routeMapPrompt(input: RouteMapPromptInput): string {
  const { width, height } = ROUTE_MAP_SIZE;
  const places = input.places.slice(0, MAX_PLACES);
  return promptText(
    [
      `为互动影游《${clip(input.title, 60)}》画一张地图,玩家要在上面挑下一站去哪。`,
      `16:9 横幅(${width}×${height}),从上往下看的平面地图。按故事选一种画法:在海上就画航海图,在城里就画街区图,在宅院里就画庭院图,在野外就画山川图。`,
      places.length > 0 && `图上分得出 ${places.length} 处地方,散开摆,用景物表示,旁边各留一小块平静的空处,以后会盖上圆形标记。上沿和左下角也留得干净一些。`,
      places.length > 0 && `这几处的样子(只画景物,不写名字):${clip(places.map((p) => (clip(p.look, 60) ? `${clip(p.title, 20)}(${clip(p.look, 60)})` : clip(p.title, 20))).join(";"), 700)}`,
      clip(input.stylePrompt, 300) && `画风:${clip(input.stylePrompt, 300)}`,
      clip(input.synopsis, 200) && `故事:${clip(input.synopsis, 200)}`,
      clip(input.note, 200) && `作者补充:${clip(input.note, 200)}`,
      "整体偏暗、低对比、颜色统一,四周可以有一圈细边框。",
    ],
    ROUTE_MAP_PROMPT_GUARD,
  );
}
