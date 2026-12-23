import { Injectable, Logger } from "@nestjs/common";
import { estimateVideoPoints, resolutionFor, snapDurationSec } from "@actiwave/canvas-model";
import type { WikiFacts } from "@actiwave/wiki";
import { NODE_ROUND_DEFAULT } from "../assets/board-generate";
import { CreditsService } from "../llm/credits.service";
import { LlmService } from "../llm/llm.service";
import { creatorJoinMode } from "../users/creator-join";

/** Wiki 里的视频价格按这么长的一拍算 */
export const FACT_VIDEO_SECONDS = 4;

/**
 * 凌波 Wiki 的实时数字(ADR-093):文章页和小秘书读同一份,都来自后台现在的配置。
 * 哪一项读不到就空着,文章照样能看;读不到的原因记日志。
 */
@Injectable()
export class WikiService {
  private readonly log = new Logger(WikiService.name);

  constructor(
    private readonly llm: LlmService,
    private readonly credits: CreditsService,
  ) {}

  async facts(userId: string | null): Promise<WikiFacts> {
    const join = creatorJoinMode();
    if (!userId) return { signedIn: false, plan: null, left: null, frame: null, videos: [], join };
    const [plan, left, frame, videos] = await Promise.all([
      this.orElse("套餐", null, () => this.credits.myPlan(userId)),
      this.orElse("余额", null, () => this.left(userId)),
      this.orElse("出图价格", null, () => this.frame()),
      this.orElse("视频价格", [], () => this.videos()),
    ]);
    return { signedIn: true, plan, left: plan ? left : null, frame, videos, join };
  }

  private async left(userId: string): Promise<WikiFacts["left"]> {
    const { generateMpt, assistantMpt, nextResetAt } = await this.credits.myCredits(userId);
    return { generateMpt, assistantMpt, nextAt: nextResetAt };
  }

  private async frame(): Promise<WikiFacts["frame"]> {
    const { items } = await this.llm.listImageModels();
    const model = items.find((m) => m.isDefault) ?? items.find((m) => !m.offline);
    return model ? { model: model.label, images: NODE_ROUND_DEFAULT, mpt: model.perImageMpt * NODE_ROUND_DEFAULT } : null;
  }

  private async videos(): Promise<WikiFacts["videos"]> {
    const { items } = await this.llm.listVideoModels();
    return items
      .filter((m) => !m.offline)
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
      .flatMap((m) => {
        const resolution = resolutionFor(m, undefined);
        const seconds = snapDurationSec(FACT_VIDEO_SECONDS, m.capabilities);
        const estimate = estimateVideoPoints(m.price, seconds, resolution);
        return estimate ? [{ model: m.label, resolution: resolution ?? null, seconds, mpt: estimate.mpt }] : [];
      });
  }

  private async orElse<T>(what: string, fallback: T, read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (e) {
      this.log.warn(`Wiki 的${what}没读到:${e instanceof Error ? e.message : String(e)}`);
      return fallback;
    }
  }
}
