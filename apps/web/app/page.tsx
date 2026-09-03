import { SCHEMA_VERSION } from "@qianmu/dsl";
import { Badge } from "@qianmu/ui";

/**
 * 千幕公共站 —— M0 骨架。
 * 规划:作品目录 / 作品详情 / 播放页(runtime-react 嵌入,云存档)。
 */
export default function HomePage() {
  return (
    <main style={{ padding: 32, maxWidth: 720 }}>
      <h1>千幕</h1>
      <p>
        <Badge>公共站骨架</Badge> 千块幕布,千种一幕
      </p>
      <p style={{ color: "#6b7280" }}>
        作品目录、详情与播放页将在此落地(当前 DSL schema v{SCHEMA_VERSION})。
      </p>
    </main>
  );
}
