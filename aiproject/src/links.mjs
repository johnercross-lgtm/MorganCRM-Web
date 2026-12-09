import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Which AI Project project belongs to which CRM folder or Telegram chat. Only identifiers are stored — the stable AI Project
 * id and the CRM folder/chat id — never a copy of the project. A CRM folder or chat may point to several projects and the
 * other way round. Nothing here changes the CRM's own folders.
 */
export function createLinkStore(dir, { now = () => Date.now() } = {}) {
  const file = dir ? join(dir, 'links.json') : null;
  let links = [];
  if (file && existsSync(file)) {
    try { links = JSON.parse(readFileSync(file, 'utf8')).links ?? []; } catch { links = []; }
  }
  const save = () => {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify({ version: 1, links }, null, 2), { mode: 0o600 });
    renameSync(temp, file);
    try { chmodSync(file, 0o600); } catch { /* best effort */ }
  };
  const same = (a, b) => a.aiProjectId === b.aiProjectId && a.kind === b.kind && a.targetId === b.targetId;
  return {
    all: () => links.map((l) => ({ ...l })),
    forProject: (aiProjectId) => links.filter((l) => l.aiProjectId === aiProjectId).map((l) => ({ ...l })),
    forTargets: (kind, ids) => links.filter((l) => l.kind === kind && ids.includes(l.targetId)).map((l) => ({ ...l })),
    add({ aiProjectId, kind, targetId, confirmedBy = 'user' }) {
      if (!aiProjectId || !['chat', 'folder'].includes(kind) || !targetId) throw Object.assign(new Error('Некорректная связь.'), { status: 400 });
      const link = { aiProjectId: String(aiProjectId), kind, targetId: String(targetId), linkedAt: now(), confirmedBy };
      if (!links.some((l) => same(l, link))) { links.push(link); save(); }
      return link;
    },
    remove({ aiProjectId, kind, targetId }) {
      const before = links.length;
      links = links.filter((l) => !same(l, { aiProjectId, kind, targetId }));
      if (links.length !== before) save();
      return before - links.length;
    },
  };
}
