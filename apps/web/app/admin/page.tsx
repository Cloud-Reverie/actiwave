import { redirect } from "next/navigation";

/** /admin 无独立首页:进入即落到用户管理(第一个上线功能) */
export default function AdminIndexPage() {
  redirect("/admin/users");
}
