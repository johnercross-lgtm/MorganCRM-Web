import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskFromMessagesAiProject } from '@/components/aiproject/TaskFromMessages';
import type { Chat, Message } from '@/lib/types';

const calls: { url: string; body?: Record<string, unknown> }[] = [];
function mock(routes: Record<string, unknown>) {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    return new Response(JSON.stringify(key ? routes[key] : { error: 'нет' }), { status: key ? 200 : 404 });
  }));
}
afterEach(() => vi.unstubAllGlobals());

const chat = { id: 'c1', title: 'Клиент', projectID: undefined, additionalProjectIDs: [] } as unknown as Chat;
const msg = (text: string) => ({ id: 'm1', text, date: 1, isOutgoing: false, senderName: 'Клиент' }) as unknown as Message;
const status = (writesEnabled: boolean) => ({ consent: true, connection: 'connected', writesEnabled });
const ctx = (mine: boolean) => ({ projects: mine ? [{ id: 'p1', name: 'Проект Один', mine: true, openTasks: [] }] : [], missingProjectIds: [] });

describe('task from chat messages', () => {
  it('opens the reviewed create form filled with the message text, in the chat\'s project', async () => {
    mock({ '/status': status(true), '/chat-context': ctx(true), '/write/plan': { planId: 'pl', action: 'create_task', projectId: 'p1', projectName: 'Проект Один', changes: [{ label: 'Название', from: '', to: 'Поправить логотип' }], warnings: [], blockers: [] } });
    render(<TaskFromMessagesAiProject chat={chat} catalogFolders={[]} messages={[msg('Поправить логотип\nна сайте')]} onClose={() => {}} />);
    const title = (await screen.findByLabelText('Название')) as HTMLInputElement;
    expect(title.value).toBe('Поправить логотип');
    expect((screen.getByLabelText('Описание') as HTMLTextAreaElement).value).toBe('Поправить логотип\nна сайте');
    fireEvent.click(screen.getByRole('button', { name: 'Проверить изменения' }));
    await screen.findByText('Будет записано в AI Project:');
    expect(calls.find((c) => c.url.endsWith('/write/plan'))?.body).toMatchObject({ action: 'create_task', projectId: 'p1', title: 'Поправить логотип' });
    expect(calls.some((c) => c.url.endsWith('/write/confirm'))).toBe(false);
  });

  it('explains what is missing instead of failing: writes off, no project linked', async () => {
    mock({ '/status': status(false), '/chat-context': ctx(true) });
    const { unmount } = render(<TaskFromMessagesAiProject chat={chat} catalogFolders={[]} messages={[msg('x')]} onClose={() => {}} />);
    expect(await screen.findByText(/Запись в AI Project выключена/)).toBeTruthy();
    unmount();
    mock({ '/status': status(true), '/chat-context': ctx(false) });
    render(<TaskFromMessagesAiProject chat={chat} catalogFolders={[]} messages={[msg('x')]} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/не связан с проектом/)).toBeTruthy());
  });
});
