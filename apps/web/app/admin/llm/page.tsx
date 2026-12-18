import { redirect } from "next/navigation";

/** 管理端 · AI 与计费的入口:渠道、模型分页(ADR-082),旧地址进来到模型页 */
export default function AdminLlmPage() {
  redirect("/admin/llm/models");
}
