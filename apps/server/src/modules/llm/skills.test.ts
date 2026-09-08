import { describe, expect, it } from "vitest";
import { SKILLS, buildMessages } from "./skills";

/** shot.beat.videoprompt(ADR-026):AI 分支的确定性部分——变量兜底与消息组装。
 *  真模型调用(30~90s)不入单测;JSON 抽取/校验由 @actiwave/llm generateStructured 自测覆盖。 */
describe("shot.beat.videoprompt skill", () => {
  const def = SKILLS["shot.beat.videoprompt"]!;

  it("variables 空输入兜底:首拍/无实体/无画风都有占位文案", () => {
    const vars = def.variables({});
    expect(vars.prevBeat).toContain("首拍");
    expect(vars.entities).toContain("无 @ 引用");
    expect(vars.style).toContain("未配置项目画风");
    expect(vars.lighting).toContain("未填写");
    expect(vars.audio).toContain("无对白");
  });

  it("buildMessages:user 模板渲染全部变量,system 含参考图规则与措辞纪律", () => {
    const messages = buildMessages(def, null, {
      intent: "开场回望",
      scene: "林探长驻足",
      lighting: "路灯昏黄",
      camera: "特写,5秒,镜头缓缓推近",
      audio: "林探长:「案子不说谎。」",
      duration: "5",
      style: "民国胶片质感",
      entities: "- 林探长(角色):32 岁私家侦探",
      prevBeat: "第 1 拍:雾巷入口",
    });
    const sys = messages[0]!;
    const user = messages[1]!;
    expect(user.role).toBe("user");
    expect(user.content).toContain("镜头意图:开场回望");
    expect(user.content).toContain("画面内容:林探长驻足");
    expect(user.content).toContain("特写,5秒,镜头缓缓推近");
    expect(user.content).toContain("- 林探长(角色):32 岁私家侦探");
    expect(user.content).toContain("前一拍:第 1 拍:雾巷入口");
    expect(user.content).toContain("总时长:5 秒");
    // system 纪律三块
    expect(sys.content).toContain("shotPrompt");
    expect(sys.content).toContain("参考图使用规则");
    expect(sys.content).toContain("角色不能重复出现");
    expect(sys.content).toContain("不添加分镜信息之外的新事实");
    // json 格式追加输出约束
    expect(sys.content).toContain("只输出");
  });

  it("admin 覆盖 userTemplate 时字段级 coalesce 生效", () => {
    const m2 = buildMessages(
      def,
      { systemPrompt: null, userTemplate: "自定义:{{scene}}", format: null },
      { scene: "X" },
    );
    expect(m2[1]!.content).toBe("自定义:X");
  });
});
