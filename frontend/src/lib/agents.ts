export type AgentEntry = {
  name: string;
  /** Relative to the Agents root. */
  path: string;
  isDirectory: boolean;
  isSymlink: boolean;
  /** A link leading out of the Agents folder: shown, never opened. */
  external: boolean;
  size?: number;
  modifiedAt?: string;
  kind: 'folder' | 'text' | 'image' | 'pdf' | 'audio' | 'video' | 'binary';
  childCount?: number;
};

export type AgentProject = {
  name: string;
  path: string;
  kind: 'project' | 'system';
  modifiedAt?: string;
  childCount: number;
  hasBridge: boolean;
  bridgeServers: string[];
  sections: string[];
};

export type AgentReference = { file: string; line?: number; text: string };
export type AgentReferences = { blocking: AgentReference[]; warnings: AgentReference[]; notes: AgentReference[] };
export type AgentRename = { name: string; warnings: AgentReference[]; notes: AgentReference[] };

export type AgentMergeMode = 'merge' | 'archive';
export type AgentMergePreview = { mode: AgentMergeMode; files: number; bytes: number; duplicates: number; renamed: number; destination: string; blocking: AgentReference[] };
export type AgentMergeResult = { target: string; files: number; duplicates: number; renamed: number; destination: string; quarantinePath?: string };

export type AgentJob = {
  id: string;
  kind: string;
  title: string;
  status: 'running' | 'succeeded' | 'failed' | 'cancelled';
  stage: 'scanning' | 'moving' | 'finishing' | 'done' | 'failed' | 'cancelled';
  message: string;
  current?: string;
  done: number;
  total: number;
  elapsedSeconds: number;
  idleSeconds: number;
  merge?: AgentMergeResult;
  error?: string;
  cancelRequested: boolean;
};

export type AgentOverview = { rootPath: string; projects: AgentProject[]; looseFiles: AgentEntry[] };

export type AgentFile = {
  path: string;
  name: string;
  kind: AgentEntry['kind'];
  mimeType: string;
  size: number;
  modifiedAt?: string;
  text?: string;
  masked: boolean;
  truncated: boolean;
  editable: boolean;
};

export type AgentBridge = {
  project: string;
  file?: string;
  servers: Array<{
    name: string;
    command: string;
    args: string[];
    env: Array<{ key: string; value: string }>;
    connectionsFile?: string;
    connectionsExist: boolean;
    connectionNames: string[];
  }>;
};

/** The standard folders of a project, in the order they are worked through. */
export const PROJECT_SECTIONS: Array<{ id: string; title: string; hint: string }> = [
  { id: 'brief', title: 'Бриф', hint: 'Что нужно клиенту и агенту' },
  { id: 'bridge', title: 'Мост', hint: 'MCP-подключения' },
  { id: 'docs', title: 'Документы', hint: 'Договоры, прайсы, переписка' },
  { id: 'knowledge', title: 'База знаний', hint: 'То, чему учим агента' },
  { id: 'artifacts', title: 'Артефакты', hint: 'Результаты работы' },
  { id: 'archive', title: 'Архив', hint: 'Старые версии' },
];

/** A chat title as a folder name; the server applies the same rule when it renames. */
export function folderNameFromTitle(title: string): string {
  let name = title.replace(/[/:\\]/g, '-').replace(/[\u0000-\u001f\u007f]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
  name = name.replace(/^\.+/, '').trim();
  return name.slice(0, 120).trim();
}

/** Chats ranked for naming a project: ones already linked first, then shared words. */
export function rankChatsForProject<T extends { id: string; title: string; agentProject?: string }>(chats: T[], project: string, query: string): T[] {
  const words = (value: string) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);
  const projectWords = new Set(words(project));
  const needle = query.trim().toLowerCase();
  return chats
    .filter((chat) => folderNameFromTitle(chat.title) !== '')
    .filter((chat) => !needle || chat.title.toLowerCase().includes(needle))
    .map((chat) => ({
      chat,
      score: (chat.agentProject === project ? 100 : 0) + words(chat.title).filter((word) => projectWords.has(word)).length * 10,
    }))
    .sort((a, b) => b.score - a.score || a.chat.title.localeCompare(b.chat.title, 'ru'))
    .map((entry) => entry.chat);
}

/** Folders most like this one by shared words (`оксана муха стаб версия` ~ `… Оксана Муха`). */
export function rankProjectsForMerge<T extends { name: string }>(projects: T[], source: string, query: string): T[] {
  const words = (value: string) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);
  const sourceWords = new Set(words(source));
  const needle = query.trim().toLowerCase();
  return projects
    .filter((project) => project.name !== source && (!needle || project.name.toLowerCase().includes(needle)))
    .map((project) => ({ project, score: words(project.name).filter((word) => sourceWords.has(word)).length }))
    .sort((a, b) => b.score - a.score || a.project.name.localeCompare(b.project.name, 'ru'))
    .map((entry) => entry.project);
}

export function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join('/');
}

export function parentPath(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function formatSize(bytes?: number): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} МБ`;
  return `${(bytes / 1024 ** 3).toFixed(1)} ГБ`;
}

/** Files in the order a person works with them: briefs first, then the rest. */
export function sectionOf(path: string, project: string): string | undefined {
  const rest = path.slice(project.length + 1);
  const first = rest.split('/')[0];
  return PROJECT_SECTIONS.some((section) => section.id === first) ? first : undefined;
}
