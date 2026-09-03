import { SCHEMA_VERSION } from "@qianmu/dsl";
import { Badge } from "@qianmu/ui";
import { useQianmuRuntime } from "@qianmu/runtime-react";

/**
 * 千幕 Studio 创作端 —— M0 骨架。
 * 规划:分支图画布(@xyflow/react)/ 分镜拍列表 / 设定卡表单 / 生成面板 / 一键试玩。
 */
export function App() {
  const runtime = useQianmuRuntime();
  return (
    <main style={{ fontFamily: "system-ui", padding: 32, maxWidth: 720 }}>
      <h1>千幕 Studio</h1>
      <p>
        <Badge>M0 骨架</Badge> 互动影游创作平台
      </p>
      <ul>
        <li>DSL schema 版本:v{SCHEMA_VERSION}</li>
        <li>运行时引擎:{runtime.engineVersion}</li>
      </ul>
      <p style={{ color: "#6b7280" }}>
        编辑器三视图(分支图 / 分镜 / 设定集)将在此落地。
      </p>
    </main>
  );
}
