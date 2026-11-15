"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSurface } from "./surface";

const stack: HTMLElement[] = [];
const focusable =
  'button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]';
function syncLayers() {
  document
    .querySelectorAll<HTMLElement>(".site-frame,.player-surface")
    .forEach((el) => {
      el.inert = stack.length > 0;
    });
  stack.forEach((el, i) => {
    el.inert = i !== stack.length - 1;
  });
}
/** Portals avoid transformed card ancestors. Only the top overlay owns focus/Esc. */
export function Overlay({
  children,
  onClose,
}: {
  children: ReactNode;
  onClose: () => void;
}) {
  const surface = useSurface();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = document.createElement("div");
    el.className = "surface-portal";
    el.dataset.surface = surface;
    document.body.appendChild(el);
    stack.push(el);
    syncLayers();
    setHost(el);
    const frame = requestAnimationFrame(() =>
      el.querySelector<HTMLElement>(focusable)?.focus(),
    );
    const key = (e: KeyboardEvent) => {
      if (stack.at(-1) !== el || e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
      }
      if (e.key === "Tab") {
        const items = Array.from(
          el.querySelectorAll<HTMLElement>(focusable),
        ).filter((x) => x.getClientRects().length && !x.closest("[inert]"));
        const first = items[0],
          last = items.at(-1);
        if (!first) {
          e.preventDefault();
          return;
        }
        if (
          e.shiftKey &&
          (!el.contains(document.activeElement) ||
            document.activeElement === first)
        ) {
          e.preventDefault();
          last?.focus();
        } else if (
          !e.shiftKey &&
          (!el.contains(document.activeElement) ||
            document.activeElement === last)
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", key);
      const i = stack.indexOf(el);
      if (i >= 0) stack.splice(i, 1);
      el.remove();
      syncLayers();
      if (previous?.isConnected && !previous.closest("[inert]"))
        previous.focus();
    };
  }, [surface]);
  return host ? createPortal(children, host) : null;
}
