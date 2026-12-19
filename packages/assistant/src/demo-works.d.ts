// 仓库自带的示范作品(apps/server/scripts/*-project.mjs)在测试和评测里用
declare module "*/scripts/demo-project.mjs" {
  import type { Project } from "@actiwave/dsl";
  export const DEMO_PROJECT: Project;
}
