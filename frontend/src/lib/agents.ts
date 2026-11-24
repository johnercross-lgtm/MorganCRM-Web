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
