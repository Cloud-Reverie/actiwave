"use client";
import { createContext, useContext, type ReactNode } from "react";
export type Surface = "workbench" | "canvas" | "player";
const SurfaceContext = createContext<Surface>("workbench");
export const useSurface = () => useContext(SurfaceContext);
export function SurfaceProvider({
  value,
  children,
}: {
  value: Surface;
  children: ReactNode;
}) {
  return (
    <SurfaceContext.Provider value={value}>{children}</SurfaceContext.Provider>
  );
}
