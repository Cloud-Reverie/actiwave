/**
 * 手机整页的返回(分镜页、人物与场景共用):列表 → 详情 → 从详情里打开的另一个,每进一层新增一条历史;
 * 底部弹出、全屏写文字也各占一条,所以系统的返回(手势或按键)总是先收起最上面那一层。
 *
 * 点「完成」或遮罩收起一层时不后退(后退是异步的,紧接着的跳转会写错地方),那条历史留着,
 * 下一层直接用它;用户按返回正好退到它上面时,再多退一步,看起来就是一次。
 * 历史条目上记着:depth = 这条下面还有几条本页的;layers = 其中最上面有几条是弹出层的。
 */
interface EntryState {
  shpDepth?: number;
  shpLayers?: number;
}

export interface HistoryHost {
  history: Pick<History, "state" | "pushState" | "replaceState" | "go">;
  location: Pick<Location, "href" | "pathname">;
}

interface Layer {
  onBack: () => void;
}

export class PhoneHistory {
  private open: Layer[] = [];
  /** 最上面有几条弹出层的历史(含已经收起、还没退掉的) */
  private entries: number;
  /** 自己调的 go() 还没回来 */
  private travelling = false;
  private readonly path: string;

  constructor(private readonly host: HistoryHost) {
    this.entries = this.state().shpLayers ?? 0;
    this.path = host.location.pathname;
  }

  private state(): EntryState {
    return (this.host.history.state ?? {}) as EntryState;
  }

  private get stale(): number {
    return Math.max(0, this.entries - this.open.length);
  }

  /** 进到下一层页面:开着的弹出层都算收起(从弹出里点进去的),它们留下的历史就给这一页用 */
  push(href: string): void {
    const depth = this.state().shpDepth ?? 0;
    this.open = [];
    if (this.entries > 0) this.host.history.replaceState({ shpDepth: depth, shpLayers: 0 }, "", href);
    else this.host.history.pushState({ shpDepth: depth + 1, shpLayers: 0 }, "", href);
    this.entries = 0;
  }

  /** 换掉当前这一条(同一层里切换) */
  replace(href: string): void {
    this.host.history.replaceState({ shpDepth: this.state().shpDepth ?? 0, shpLayers: this.entries }, "", href);
  }

  /** 退回上一层页面;直接打开的链接下面没有本页的历史,就换成 fallback */
  up(fallback: string): void {
    const depth = this.state().shpDepth ?? 0;
    // 从弹出里点的(删除这一拍):弹出层也一起退掉
    this.open = [];
    const steps = this.entries + 1;
    if (depth >= steps) {
      this.travelling = true;
      this.entries = 0;
      this.host.history.go(-steps);
    } else this.replace(fallback);
  }

  /** 弹出一层;返回收起它的函数 */
  openLayer(onBack: () => void): () => void {
    const layer: Layer = { onBack };
    if (this.stale === 0) {
      const depth = this.state().shpDepth ?? 0;
      this.host.history.pushState({ shpDepth: depth + 1, shpLayers: this.entries + 1 }, "", this.host.location.href);
      this.entries += 1;
    }
    this.open.push(layer);
    return () => {
      this.open = this.open.filter((l) => l !== layer);
    };
  }

  /** 接 popstate */
  onPop(): void {
    // 已经离开这一页了
    if (this.host.location.pathname !== this.path) return;
    const before = this.entries;
    this.entries = this.state().shpLayers ?? 0;
    if (this.travelling) {
      this.travelling = false;
      return;
    }
    if (this.open.length > this.entries) {
      const closing = this.open.splice(this.entries);
      for (const l of closing.reverse()) l.onBack();
      return;
    }
    // 退掉的只是一条已经收起的:再退一步,才是用户要的
    if (before > this.entries) {
      this.host.history.go(-1);
    }
  }
}
