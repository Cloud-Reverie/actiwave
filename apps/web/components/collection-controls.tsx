"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  defaultCollectionPreferences,
  readCollectionPreferences,
  sizeKey,
  viewKey,
  type CollectionPreferences,
} from "@/lib/collection-preferences";
import { Tabs } from "@/components/tabs";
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
        <Tabs
          className="card-size-switch"
          label="卡片规格"
          size="sm"
          value={view.size}
          onChange={(size) => onChange({ size })}
          items={[
            { value: "lg", label: "大" },
            { value: "md", label: "中" },
            { value: "sm", label: "小" },
          ]}
        />
      )}
      {allowList && (
        <Tabs
          className="card-size-switch"
          label="显示方式"
          size="sm"
          value={view.mode}
          onChange={(mode) => onChange({ mode })}
          items={[
            { value: "cards", label: "卡片" },
            { value: "list", label: "列表" },
          ]}
        />
      )}
    </div>
  );
}
