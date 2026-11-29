"use client";
import { createContext, useContext } from "react";
/** 面板里的草稿有改动(侧滑面板据此在关闭时确认放弃) */
export const DraftChangeContext = createContext<() => void>(() => {});
export const useDraftChange = () => useContext(DraftChangeContext);
/** 面板里的改动已经提交(如「创建并添加」成功后输入框清空):关闭时不再确认 */
export const DraftSettledContext = createContext<() => void>(() => {});
export const useDraftSettled = () => useContext(DraftSettledContext);
