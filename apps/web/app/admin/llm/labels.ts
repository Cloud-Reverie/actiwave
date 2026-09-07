"use client";

/**
 * 管理端 · LLM 管理面(ADR-019),管"资源与路由"不管 prompt(skill registry 在代码)。
 * 本文件被拆成三页:/admin/llm(模型管理)/admin/llm/routes(路由)/admin/llm/usage(用量)。
 */

export const MODALITY_LABEL: Record<string, string> = {
  chat: "文本",
  image: "图片",
  audio: "声音",
  video: "视频",
  embedding: "向量",
};
