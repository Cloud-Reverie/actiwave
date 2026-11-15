"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  defaultCollectionPreferences,
  readCollectionPreferences,
  sizeKey,
  viewKey,
  type CollectionPreferences,
} from "@/lib/collection-preferences";
export function useCollectionPreferences(scope: string) {
  const [view, setView] = useState<CollectionPreferences>(
    defaultCollectionPreferences,
  );
  const currentView = useRef(view);
  useEffect(() => {
    const read = () => {
      try {
        localStorage.getItem(sizeKey);
        const next = readCollectionPreferences(localStorage, scope);
        currentView.current = next;
        setView(next);
      } catch {}
    };
    read();
    window.addEventListener("storage", read);
    window.addEventListener("actiwave:collection", read);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener("actiwave:collection", read);
    };
  }, [scope]);
  const update = useCallback(
    (patch: Partial<CollectionPreferences>) => {
      const next = { ...currentView.current, ...patch };
      currentView.current = next;
      setView(next);
      // Storage can be denied or full. The current page must still respond to controls.
      try {
        localStorage.setItem(sizeKey, next.size);
        const { size, ...local } = next;
        localStorage.setItem(viewKey(scope), JSON.stringify(local));
        window.dispatchEvent(new Event("actiwave:collection"));
      } catch {}
    },
    [scope],
  );
  return [view, update] as const;
}
export function CollectionControls({
  view,
  onChange,
  allowList = true,
}: {
  view: CollectionPreferences;
  onChange: (patch: Partial<CollectionPreferences>) => void;
  allowList?: boolean;
}) {
  return (
    <div className="collection-controls">
      {view.mode === "cards" && (
        <div className="card-size-switch" role="group" aria-label="卡片规格">
          {(["lg", "md", "sm"] as const).map((s, i) => (
            <button
              key={s}
              type="button"
              aria-pressed={view.size === s}
              className={view.size === s ? "active" : ""}
              onClick={() => onChange({ size: s })}
            >
              {["大", "中", "小"][i]}
            </button>
          ))}
        </div>
      )}
      {allowList && (
        <div className="card-size-switch" role="group" aria-label="显示方式">
          <button
            type="button"
            aria-pressed={view.mode === "cards"}
            className={view.mode === "cards" ? "active" : ""}
            onClick={() => onChange({ mode: "cards" })}
          >
            卡片
          </button>
          <button
            type="button"
            aria-pressed={view.mode === "list"}
            className={view.mode === "list" ? "active" : ""}
            onClick={() => onChange({ mode: "list" })}
          >
            列表
          </button>
        </div>
      )}
    </div>
  );
}
