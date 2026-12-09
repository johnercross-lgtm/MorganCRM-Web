import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useChatAiProjects } from '@/lib/aiproject-links';
import type { Chat, CRMFolder } from '@/lib/types';

function Probe({ chat, folders }: { chat: Chat; folders: CRMFolder[] }) {
  const marks = useChatAiProjects(chat, folders);
  return <div data-testid={chat.id}>{marks.map((m) => `${m.name}|${m.status}`).join(';')}</div>;
}
afterEach(() => vi.unstubAllGlobals());

describe('AI Project marks in the chat list', () => {
  it('marks a chat linked directly, or through its folder or a parent folder, and no other', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const body = url.endsWith('/status') ? { consent: true, connection: 'connected' }
        : url.endsWith('/links') ? { links: [{ aiProjectId: 'p1', kind: 'chat', targetId: 'c1' }, { aiProjectId: 'p2', kind: 'folder', targetId: 'root' }] }
        : { projects: [{ id: 'p1', name: 'Проект Один', status: 'В роботі' }, { id: 'p2', name: 'Проект Два', status: 'Переговори' }] };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    const folders = [{ id: 'child', parentID: 'root' }, { id: 'root' }] as unknown as CRMFolder[];
    const chat = (id: string, projectID?: string) => ({ id, projectID, additionalProjectIDs: [] }) as unknown as Chat;
    render(<><Probe chat={chat('c1')} folders={folders} /><Probe chat={chat('c2', 'child')} folders={folders} /><Probe chat={chat('c3')} folders={folders} /></>);
    await waitFor(() => expect(screen.getByTestId('c1').textContent).toBe('Проект Один|В роботі'));
    expect(screen.getByTestId('c2').textContent).toBe('Проект Два|Переговори'); // via the parent folder
    expect(screen.getByTestId('c3').textContent).toBe('');
  });
});
