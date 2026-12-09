'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { aiproject, AIPROJECT_LINKS_EVENT } from './aiproject';
import type { Chat, CRMFolder } from './types';

type Snapshot = { chats: Map<string, string[]>; folders: Map<string, string[]>; projects: Map<string, { name: string; status: string }> };
const EMPTY: Snapshot = { chats: new Map(), folders: new Map(), projects: new Map() };

let snapshot = EMPTY;
let started = false;
let loading = false;
let lastLoad = 0;
const listeners = new Set<() => void>();

async function load() {
  if (loading) return;
  loading = true; lastLoad = Date.now();
  try {
    const status = await aiproject.status();
    if (!status.consent || status.connection === 'needs-login' || status.connection === 'needs-consent') { snapshot = EMPTY; return; }
    const [{ links }, overview] = await Promise.all([aiproject.links(), aiproject.overview().catch(() => null)]);
    const chats = new Map<string, string[]>(); const folders = new Map<string, string[]>();
    for (const link of links) {
      const target = link.kind === 'chat' ? chats : folders;
      target.set(link.targetId, [...(target.get(link.targetId) ?? []), link.aiProjectId]);
    }
    snapshot = { chats, folders, projects: new Map((overview?.projects ?? []).map((p) => [p.id, { name: p.name, status: p.status }])) };
  } catch { /* the service may be off: the list simply shows no marks */ } finally {
    loading = false;
    listeners.forEach((l) => l());
  }
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  void load();
  window.addEventListener(AIPROJECT_LINKS_EVENT, () => void load());
  window.addEventListener('focus', () => { if (Date.now() - lastLoad > 60_000) void load(); });
}

const subscribe = (listener: () => void) => { start(); listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The AI Project projects a conversation belongs to: linked to the chat itself or to one of its folders (or their parents). */
export function useChatAiProjects(chat: Chat, folders: CRMFolder[]): { id: string; name: string; status: string }[] {
  const snap = useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
  return useMemo(() => {
    const ids = new Set<string>(snap.chats.get(chat.id) ?? []);
    if (snap.folders.size) {
      const seen = new Set<string>();
      for (const start of [chat.projectID, ...(chat.additionalProjectIDs ?? [])]) {
        let id = start;
        for (let depth = 0; id && depth < 12 && !seen.has(id); depth += 1) {
          seen.add(id);
          for (const project of snap.folders.get(id) ?? []) ids.add(project);
          id = folders.find((f) => f.id === id)?.parentID;
        }
      }
    }
    return [...ids].map((id) => ({ id, name: snap.projects.get(id)?.name ?? 'Проект AI Project', status: snap.projects.get(id)?.status ?? '' }));
  }, [snap, chat.id, chat.projectID, chat.additionalProjectIDs, folders]);
}
