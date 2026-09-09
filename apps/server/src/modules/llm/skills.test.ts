import { describe, expect, it } from "vitest";
import { SKILLS, buildMessages, tidyPrompt } from "./skills";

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

/** codex.profile.expand:作品上下文注入(叙事根/画风)与空白简介兜底 */
describe("codex.profile.expand skill", () => {
  const def = SKILLS["codex.profile.expand"]!;

  it("注入 synopsis/stylePrompt 时进入 user 消息;空白简介兜底指向作品设定", () => {
    const messages = buildMessages(def, null, {
      name: "谢明玦",
      type: "character",
      profile: "",
      synopsis: "大胤王朝末年,权谋与战争交织的双线叙事",
      stylePrompt: "水墨工笔混合,冷青与暗金色调",
    });
    const user = messages[1]!.content;
    expect(user).toContain("作品简介:大胤王朝末年,权谋与战争交织的双线叙事");
    expect(user).toContain("画风:水墨工笔混合,冷青与暗金色调");
    expect(user).toContain("结合上方作品设定合理发挥");
  });

  it("无作品上下文时占位「(未填)」,不阻塞扩写", () => {
    const vars = def.variables({ name: "X", type: "scene" });
    expect(vars.synopsisHint).toBe("(未填)");
    expect(vars.styleHint).toBe("(未填)");
  });

  it("类型纪律:场景扩写明确禁止人物(定场图要求纯画面无人物);人物/物品各有聚焦", () => {
    const scene = def.variables({ type: "scene", name: "雁门关" });
    expect(scene.typeRule).toContain("不要出现人物");
    expect(scene.typeRule).toContain("定场图");
    const character = def.variables({ type: "character", name: "X" });
    expect(character.typeRule).toContain("聚焦人物本身");
    const item = def.variables({ type: "item", name: "X" });
    expect(item.typeRule).toContain("聚焦物品本体");
    // 进 user 消息(不是死变量)
    const messages = buildMessages(def, null, { type: "scene", name: "雁门关" });
    expect(messages[1]!.content).toContain("不要出现人物");
  });
});

/** tidyPrompt:空变量在拼装模板里留下的连续句读合一(imageset 终稿清理) */
describe("tidyPrompt", () => {
  it("「。。 ,」「。 。」等连续句读归一,空白合一", () => {
    expect(tidyPrompt("游戏角色立绘素材:萧彻。 。全身正面。水彩手绘风,纯白色背景")).toBe(
      "游戏角色立绘素材:萧彻。全身正面。水彩手绘风,纯白色背景",
    );
    expect(tidyPrompt("素材:X。 ,纯白色背景")).toBe("素材:X,纯白色背景");
    expect(tidyPrompt("a ,  b")).toBe("a , b");
  });

  it("正常 prompt 原样通过(仅去多余空白)", () => {
    const p = "游戏角色立绘素材:萧彻。古风青年,月白长袍。全身·正面。水墨工笔,纯白色背景,只画人物本身。";
    expect(tidyPrompt(p)).toBe(p);
  });
});
