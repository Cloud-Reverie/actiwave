import { z } from "zod";

/**
 * 表单校验的中文兜底提示(只在浏览器端装,server 不装):
 * schema 里写了自定义文案的照旧用自定义文案;没写的不再显示 zod 默认英文(如 "Too small: expected string to have >=1 characters")。
 */
export function installFriendlyZodMessages(): void {
  z.config({
    customError: (iss) => {
      const origin = "origin" in iss ? iss.origin : undefined;
      switch (iss.code) {
        case "too_small": {
          const min = Number(iss.minimum);
          if (origin === "string") return min <= 1 ? "请填写这一项" : `至少 ${min} 个字`;
          if (origin === "array" || origin === "set") return min <= 1 ? "请至少选一项" : `至少选 ${min} 项`;
          return `不能小于 ${min}`;
        }
        case "too_big": {
          const max = Number(iss.maximum);
          if (origin === "string") return `最多 ${max} 个字`;
          if (origin === "array" || origin === "set") return `最多选 ${max} 项`;
          return `不能大于 ${max}`;
        }
        case "invalid_type":
          return iss.input === undefined || iss.input === null || iss.input === "" ? "请填写这一项" : "格式不正确";
        case "invalid_format":
          if (iss.format === "url") return "请填写完整的链接（以 http:// 或 https:// 开头）";
          if (iss.format === "email") return "邮箱格式不正确";
          return "格式不正确";
        case "invalid_value":
          return "请从可选项里选择";
        default:
          return "格式不正确";
      }
    },
  });
}
