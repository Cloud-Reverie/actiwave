import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 定位 apps/player 工程:源码(src/*)与打包产物(dist/*)目录深度不同,
 * 相对拼装不可靠——统一从模块位置向上探测 player/pubspec.yaml。
 * builder 与 player 同仓部署(ADR-034:模板复制 + flutter build)。
 */
export function resolvePlayerDir(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "player", "pubspec.yaml"))) return join(dir, "player");
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error("未找到 apps/player 工程(builder 需与 player 同仓部署)");
    }
    dir = parent;
  }
}
