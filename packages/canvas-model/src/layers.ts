/**
 * 各层画布配置:每层是一份声明式配置。「＋ 添加」菜单、从端口拖出的新建菜单、能否松手连线都从这里读出来。
 * 一处编辑:每种数据只在一层可改,其它层显示折叠或引用形态(选择只在分镜层改,设定只在人物与场景页改,判定线只在剧情分支层改)。
 */
import type { NodeKind } from "./kinds";

export const LAYER_IDS = ["structure", "storyline", "shot"] as const;
export type LayerId = (typeof LAYER_IDS)[number];

/** full = 完整卡片;collapsed = 折叠(剧情分支里的选项点);bar = 底条;portal = 传送门(只读);ref = 引用(淡色、虚线、只读) */
export type NodeForm = "full" | "collapsed" | "bar" | "portal" | "ref";

export interface LayerConfig {
  label: string;
  show: Partial<Record<NodeKind, NodeForm>>;
  create: readonly NodeKind[];
}

export const LAYERS = {
  structure: {
    label: "作品结构",
    show: { work: "full", cast: "full", storyline: "full", variable: "bar" },
    create: ["cast", "storyline", "variable"],
  },
  storyline: {
    label: "剧情分支",
    show: { start: "full", shot: "full", ending: "full", choice: "collapsed" },
    create: ["shot", "ending"],
  },
  shot: {
    label: "分镜",
    show: {
      beat: "full", image: "full", video: "full", sound: "full", choice: "full",
      shot: "portal", entity: "ref", variable: "ref",
    },
    create: ["beat", "image", "video", "sound", "choice"],
  },
} as const satisfies Record<LayerId, LayerConfig>;

export function formIn(layer: LayerId, kind: NodeKind): NodeForm | undefined {
  return (LAYERS[layer].show as Partial<Record<NodeKind, NodeForm>>)[kind];
}

/** 这一层能不能改这种节点:完整形态才能改,传送门和引用只读 */
export function editableIn(layer: LayerId, kind: NodeKind): boolean {
  return formIn(layer, kind) === "full";
}

export function creatableIn(layer: LayerId, kind: NodeKind): boolean {
  return (LAYERS[layer].create as readonly NodeKind[]).includes(kind);
}
