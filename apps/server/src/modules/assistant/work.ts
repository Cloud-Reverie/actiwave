/**
 * 小秘书看到的作品(ADR-086),从草稿的剧本内容(ScriptService.draftSource,和导出剧本同一份数据)组装:
 * - project:dsl 的 Project(实体按 id 引用),读类工具在它上面检索、校验;boards:各分镜的画布板;
 *   l10n:加了别的语言的作品带上语言设置和各语言的文字译文(ADR-088);genDefaults:作品的生成默认(第三期,ADR-089)。
 *   sourceLang:原文语言(选音色按它给音色表);music:素材库里上传的音频(选配乐用),ADR-095。
 *   这些合起来是改动集的快照(ADR-087),工作副本 = 快照 + 这个对话里还没处理的暂存改动;
 * - script:放进对话第一条消息的剧本文件(exportScript,实体写名称,ADR-059 为 AI 代理设计的形状),
 *   去掉画布板、译文、主题、排布这些模型用不上又占篇幅的部分。
 * 只读对话者自己的作品(draftSource 里做归属校验)。
 */
import { Injectable } from "@nestjs/common";
import { exportScript, readLanguages, type Project } from "@actiwave/dsl";
import { readGenDefaults } from "@actiwave/api";
import type { WorkCopy } from "@actiwave/assistant";
import { ProjectsRepository } from "../projects/projects.repository";
import { ProjectsService } from "../projects/projects.service";
import { ScriptService } from "../projects/script.service";
import { AssistantAssets } from "./assets";

export interface WorkSnapshot extends WorkCopy {
  script: Record<string, unknown>;
}

@Injectable()
export class WorkSnapshots {
  constructor(
    private readonly scripts: ScriptService,
    private readonly projects: ProjectsService,
    private readonly repo: ProjectsRepository,
    private readonly assets: AssistantAssets,
  ) {}

  async load(userId: string, projectId: string): Promise<WorkSnapshot> {
    const source = await this.scripts.draftSource(userId, projectId);
    const row = await this.repo.findById(projectId);
    const music = await this.assets.music(projectId);
    const l10n = row ? await this.projects.assistantL10n(projectId, row, source.shots) : undefined;
    const info = source.project;
    const storylines = source.storylines.map((l) => ({ id: l.id, title: l.title, graph: l.graph, ...(l.route ? { route: l.route } : {}) }));
    const project = {
      schemaVersion: 1,
      meta: { title: info.title, tags: [], ...(info.synopsis ? { synopsis: info.synopsis } : {}), ...(info.narratorVoice ? { narratorVoice: info.narratorVoice } : {}) },
      premise: info.premise,
      style: { prompt: info.stylePrompt },
      variables: info.variables,
      codex: source.codex,
      ...(info.selection ? { selection: info.selection } : {}),
      storylines,
      shots: source.shots,
      ...(info.chapters ? { chapters: info.chapters } : {}),
    } as Project;
    const file = exportScript({
      project: {
        title: info.title,
        ...(info.synopsis ? { synopsis: info.synopsis } : {}),
        premise: info.premise,
        stylePrompt: info.stylePrompt,
        variables: info.variables,
        ...(info.selection ? { selection: info.selection } : {}),
        ...(info.chapters ? { chapters: info.chapters } : {}),
      },
      codex: source.codex,
      storylines,
      shots: source.shots,
    });
    const { format: _format, schemaVersion: _version, ...script } = file;
    return { project, boards: source.shotBoards, ...(l10n ? { l10n } : {}), genDefaults: readGenDefaults(row?.genDefaults), sourceLang: readLanguages(row?.languages).source, music, script };
  }
}
