import { redirect } from "next/navigation";

/** 创作端根:直接进「我的作品」(布局层守卫 + 侧边栏在 layout.tsx) */
export default function CreatePage() {
  redirect("/create/projects");
}
