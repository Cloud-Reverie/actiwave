import type { HTMLAttributes } from "react";
/** Server-compatible surface shared by public works, projects and asset cards. */
export function ContentCard({
  className = "",
  children,
  ...props
}: HTMLAttributes<HTMLElement>) {
  return (
    <article className={`content-card ${className}`} {...props}>
      {children}
    </article>
  );
}
