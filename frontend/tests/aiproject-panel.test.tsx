import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiProjectChatPanel, OPEN_AIPROJECT_EVENT } from '@/components/AiProjectChatPanel';
import { ConnectPanel } from '@/components/aiproject/parts';
import type { ApStatus } from '@/lib/aiproject';
import { makeChat } from './factories';

const status = (patch: Partial<ApStatus> = {}): ApStatus => ({ consent: true, connection: 'connected', email: 'me@example.test', user: null, accessValidUntil: null, fetchedAt: null, ageSec: 10, ttlSec: 300, lastError: null, appUrl: 'https://ai-project.app', readOnly: true, writesEnabled: false, ...patch });
const project = { id: 'p_clinic', name: 'AI( mirumclinic )MyChatBot', company: 'mirumclinic', status: 'В роботі', warmth: '', tasks: { open: 2, overdue: 1, done: 0, total: 2 }, sameNameCount: 1, url: 'https://ai-project.app/projects/p_clinic', links: [], linkedVia: ['chat'], openTasks: [{ id: 't1', title: 'Налаштувати календар', status: 'todo', priority: 'high', deadline: '2020-01-01T00:00:00+00:00', overdue: true, responsible: null }] };
const fresh = { fetchedAt: '2026-12-09T10:00:00Z', ageSec: 5, stale: false, error: null };

function mockFetch(routes: Record<string, unknown>, calls: { url: string; body?: unknown }[] = []) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    if (!key) return new Response(JSON.stringify({ error: 'нет маршрута' }), { status: 404 });
    return new Response(JSON.stringify(routes[key]), { status: 200 });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('AiProjectChatPanel (the AI Project block in every conversation card)', () => {
  const chat = makeChat({ id: '555', title: 'Клиника', agentProject: 'AI( mirumclinic )MyChatBot' });

  it('invites to connect when the section is not set up, instead of showing data', async () => {
    mockFetch({ '/status': status({ consent: false, connection: 'needs-consent' }) });
    render(<AiProjectChatPanel chat={chat} catalogFolders={[]} />);
    expect(await screen.findByText('Подключить AI Project')).toBeTruthy();
  });

  it('shows the linked project with its overdue task, and opens the full card over the chat', async () => {
    mockFetch({ '/status': status(), '/chat-context': { ...fresh, projects: [project], missingProjectIds: [], suggestion: null } });
    const opened = vi.fn();
    window.addEventListener(OPEN_AIPROJECT_EVENT, (e) => opened((e as CustomEvent).detail));
    render(<AiProjectChatPanel chat={chat} catalogFolders={[]} />);
    expect(await screen.findByText('Налаштувати календар')).toBeTruthy();
    expect(screen.getByText('1 просроч.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Открыть карточку/ }));
    expect(await screen.findByRole('dialog', { name: 'Проект AI Project' })).toBeTruthy(); // large card over the chat, not a section switch
    expect(opened).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    const original = screen.getByRole('link', { name: /AI Project/ }) as HTMLAnchorElement;
    expect(original.href).toBe('https://ai-project.app/projects/p_clinic');
    expect(original.rel).toContain('noopener');
  });

  it('only suggests an exact match and links nothing until the user confirms', async () => {
    const calls = mockFetch({
      '/status': status(),
      '/chat-context': { ...fresh, projects: [], missingProjectIds: [], suggestion: { key: 'agent', status: 'exact', candidates: [{ id: 'p_clinic', name: 'AI( mirumclinic )MyChatBot', company: 'mirumclinic', status: 'В роботі', updatedAt: null, openTasks: 2, url: '' }] } },
      '/links': { link: {} },
    });
    render(<AiProjectChatPanel chat={chat} catalogFolders={[]} />);
    const button = await screen.findByRole('button', { name: 'Связать с этим чатом' });
    expect(calls.some((c) => c.url.endsWith('/links'))).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/links'))?.body).toEqual({ aiProjectId: 'p_clinic', kind: 'chat', targetId: '555' }));
  });

  it('makes the user choose when the match is ambiguous', async () => {
    const calls = mockFetch({
      '/status': status(),
      '/chat-context': { ...fresh, projects: [], missingProjectIds: [], suggestion: { key: 'agent', status: 'ambiguous', candidates: [
        { id: 'p_1', name: 'AI(Amway)MyChatBot', company: 'Amway', status: 'В роботі', updatedAt: null, openTasks: 0, url: '' },
        { id: 'p_2', name: 'AI(Amway)MyChatBot', company: 'Amway', status: 'Переговори', updatedAt: null, openTasks: 0, url: '' },
      ] } },
    });
    render(<AiProjectChatPanel chat={chat} catalogFolders={[]} />);
    const confirm = await screen.findByRole('button', { name: 'Связать с этим чатом' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/links'))).toBe(false);
  });

  it('says so when AI Project is unreachable and the data is old', async () => {
    mockFetch({ '/status': status(), '/chat-context': { fetchedAt: 'x', ageSec: 1800, stale: true, error: { code: 'unreachable', message: 'AI Project не отвечает.' }, projects: [project], missingProjectIds: [], suggestion: null } });
    render(<AiProjectChatPanel chat={chat} catalogFolders={[]} />);
    expect(await screen.findByText(/AI Project недоступен — данные 30 мин назад/)).toBeTruthy();
  });
});

describe('ConnectPanel', () => {
  beforeEach(() => vi.useRealTimers());

  it('does not allow signing in before the owner consent is confirmed', () => {
    render(<ConnectPanel status={status({ consent: false, connection: 'needs-consent' })} onChanged={() => {}} />);
    expect((screen.getByRole('button', { name: /Войти/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByPlaceholderText('Пароль') as HTMLInputElement).disabled).toBe(true);
  });

  it('sends the password once and clears the field afterwards', async () => {
    const calls = mockFetch({ '/auth/login': status() });
    const changed = vi.fn();
    render(<ConnectPanel status={status({ consent: true, connection: 'needs-login', email: '' })} onChanged={changed} />);
    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'me@example.test' } });
    fireEvent.change(screen.getByPlaceholderText('Пароль'), { target: { value: 'secret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: /Войти/ }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(calls[0].body).toEqual({ email: 'me@example.test', password: 'secret-pass' });
    expect((screen.getByPlaceholderText('Пароль') as HTMLInputElement).value).toBe('');
  });
});
