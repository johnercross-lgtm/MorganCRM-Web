import { api } from './api';
import { joinPath } from './agents';
import { agentFolderNameFromChat, briefFromChat, crmFolderNameFromChat } from './project-names';
import type { Chat, CRMCatalog } from './types';

type Patch = (chatID: string, patch: Record<string, unknown>) => Promise<void>;

/**
 * An Agents project folder for a client: named like the chat, started with a brief filled from the
 * CRM, and linked to the chat. A folder that already exists is not touched, only linked.
 */
export async function createAgentProjectForChat(
  chat: Chat, patch: Patch, folderTitles: string[] = [], nameOverride?: string,
): Promise<{ name: string; created: boolean }> {
  const name = (nameOverride ?? agentFolderNameFromChat(chat)).trim();
  if (!name) throw new Error('У диалога нет названия, из которого можно сделать папку.');
  let created = true;
  try {
    await api.agentsCreateProject(name);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : '';
    if (!/уже есть/i.test(message)) throw reason;
    created = false;
  }
  if (created) {
    try { await api.agentsSave(joinPath(name, 'brief', 'BRIEF.md'), briefFromChat(chat, name, folderTitles)); }
    catch { /* the folder is made; an empty brief is not worth failing for */ }
  }
  await patch(chat.id, { agentProject: name });
  return { name, created };
}

/** A CRM folder for a client: made, then the chat is filed in it (as the main folder, or an extra one). */
export async function createCrmFolderForChat(
  chat: Chat, title: string, parentID: string | undefined,
  createFolder: (title: string, parentID?: string) => Promise<CRMCatalog>, patch: Patch,
): Promise<void> {
  const catalog = parentID ? await createFolder(title, parentID) : await createFolder(title);
  const created = catalog.folders.find((folder) => folder.title === title && (folder.parentID ?? undefined) === parentID);
  if (!created) return;
  if (chat.projectID && chat.projectID !== created.id) {
    await patch(chat.id, { additionalProjectIDs: [...new Set([...chat.additionalProjectIDs, created.id])] });
  } else {
    await patch(chat.id, { projectID: created.id });
  }
}

export { crmFolderNameFromChat };
