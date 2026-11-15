"use client";
import { createContext, useContext } from "react";
export const DraftChangeContext = createContext<() => void>(() => {});
export const useDraftChange = () => useContext(DraftChangeContext);
