"use client";
import type { ReactNode } from "react";
import {
  CollectionControls,
  useCollectionPreferences,
} from "./collection-controls";
export function PublicCollection({
  scope,
  header,
  filters,
  children,
  pager,
}: {
  scope: string;
  header: ReactNode;
  filters: ReactNode;
  children: ReactNode;
  pager: ReactNode;
}) {
  const [view, update] = useCollectionPreferences(scope);
  return (
    <main className="public-collection list-view">
      <div className="list-heading">
        {header}
        <div className="public-collection-toolbar">
          {filters}
          <CollectionControls view={view} onChange={update} />
        </div>
      </div>
      <div className="list-scroll" tabIndex={0} aria-label="公开作品">
        <div
          className={`works-grid size-${view.size}${view.mode === "list" ? " collection-list" : ""}`}
        >
          {children}
        </div>
      </div>
      {pager ? <div className="list-pager">{pager}</div> : null}
    </main>
  );
}
