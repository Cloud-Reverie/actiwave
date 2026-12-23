import type { WikiCategory } from "@actiwave/wiki/meta";
import type { ComponentType } from "react";
import { IconFlag, IconHelp, IconShield, IconTitle } from "@/components/icons";

/** 四类文章的图标;首页(服务端渲染)和目录都用,所以单独成文件 */
export const CATEGORY_ICONS: Record<WikiCategory, ComponentType<{ size?: number }>> = { start: IconFlag, terms: IconTitle, rules: IconShield, faq: IconHelp };
