"use client";
import { useEffect, useId } from "react";
const drafts = new Map<string, boolean>();
let askDiscard: (() => Promise<boolean>) | undefined;
let approvedUntil = 0;
const hasDraft = () => [...drafts.values()].some(Boolean);
/** 页面上有没有还没保存的修改(小秘书应用、撤销改动之前看一眼,免得和没保存的修改互相覆盖) */
export const hasUnsavedDrafts = hasDraft;
export function installDiscardHandler(handler: () => Promise<boolean>) {
  askDiscard = handler;
  return () => {
    if (askDiscard === handler) askDiscard = undefined;
  };
}
export const confirmDiscardChanges = async (dirty: boolean): Promise<boolean> =>
  !dirty || (await askDiscard?.()) === true;
export async function confirmNavigation() {
  const accepted = await confirmDiscardChanges(hasDraft());
  if (accepted) approvedUntil = Date.now() + 500;
  return accepted;
}
let subscribers = 0;
const replay = new WeakSet<HTMLAnchorElement>();
function beforeUnload(e: BeforeUnloadEvent) {
  if (hasDraft() && Date.now() > approvedUntil) {
    e.preventDefault();
    e.returnValue = "";
  }
}
function linkClick(e: MouseEvent) {
  if (
    e.defaultPrevented ||
    e.button !== 0 ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey
  )
    return;
  const a = (e.target as Element)?.closest<HTMLAnchorElement>("a[href]");
  if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
  if (replay.has(a)) {
    replay.delete(a);
    return;
  }
  const dest = new URL(a.href, location.href);
  if (
    dest.origin === location.origin &&
    dest.pathname === location.pathname &&
    dest.search === location.search
  )
    return;
  if (!hasDraft()) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  void confirmNavigation().then((accepted) => {
    if (accepted && a.isConnected) {
      replay.add(a);
      a.click();
    }
  });
}
type Navigation = EventTarget & { traverseTo: (key: string) => unknown };
const navigationApi = () =>
  (window as unknown as { navigation?: Navigation }).navigation;
function traverse(e: Event) {
  const event = e as Event & {
    navigationType?: string;
    destination?: { key: string };
  };
  if (
    event.navigationType !== "traverse" ||
    !event.cancelable ||
    !hasDraft() ||
    Date.now() <= approvedUntil
  )
    return;
  event.preventDefault();
  const key = event.destination?.key;
  void confirmNavigation().then((accepted) => {
    if (accepted && key) navigationApi()?.traverseTo(key);
  });
}
/** Register actual dirty drafts, not merely an open editor. Link and unload guards are shared. */
export function useUnsavedChanges(dirty: boolean) {
  const id = useId();
  useEffect(() => {
    drafts.set(id, dirty);
    return () => {
      drafts.delete(id);
    };
  }, [id, dirty]);
  useEffect(() => {
    const navigation = navigationApi();
    if (subscribers++ === 0) {
      window.addEventListener("beforeunload", beforeUnload);
      document.addEventListener("click", linkClick, true);
      navigation?.addEventListener("navigate", traverse);
    }
    return () => {
      if (--subscribers === 0) {
        window.removeEventListener("beforeunload", beforeUnload);
        document.removeEventListener("click", linkClick, true);
        navigation?.removeEventListener("navigate", traverse);
      }
    };
  }, []);
}
