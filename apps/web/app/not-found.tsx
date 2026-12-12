import Link from "next/link";
import { StatusPage } from "@/components/status-page";

export default function NotFound() {
  return (
    <StatusPage
      code="404"
      title="这一页走丢了"
      actions={
        <>
          <Link className="btn btn-primary" href="/">
            去发现作品
          </Link>
          <Link className="btn btn-secondary" href="/create/projects">
            我的作品
          </Link>
        </>
      }
    >
      链接可能输错了，或者内容已经下线、被删除。
    </StatusPage>
  );
}
