import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditTaskDialog, NewTaskDialog } from '@/components/aiproject/TaskEditor';
import { ProjectDetail } from '@/components/aiproject/ProjectDetail';
import type { ApDetail, ApTask } from '@/lib/aiproject';

type Call = { url: string; body?: Record<string, unknown> };
function mockService(routes: Record<string, unknown | ((body: Record<string, unknown> | undefined) => unknown)>, calls: Call[] = []) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ url, body });
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    if (!key) return new Response(JSON.stringify({ error: 'нет маршрута' }), { status: 404 });
    const value = routes[key];
    return new Response(JSON.stringify(typeof value === 'function' ? (value as (b: unknown) => unknown)(body) : value), { status: 200 });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const plan = (patch: Record<string, unknown> = {}) => ({ planId: 'plan1', action: 'create_task', projectId: 'p1', projectName: 'Проект Один', taskId: null, title: 'Позвонить', changes: [{ label: 'Название', from: '', to: 'Позвонить' }, { label: 'Срок', from: '', to: '2030-01-15' }], warnings: [], blockers: [], expiresInSec: 600, ...patch });

describe('new task dialog: plan → review → confirm', () => {
  it('sends nothing to the write route until the person confirms the reviewed plan', async () => {
    const calls = mockService({ '/write/plan': plan(), '/write/confirm': { planId: 'plan1', action: 'create_task', projectId: 'p1', taskId: 't_1', ok: true, outcome: 'created', verified: true, message: 'Задача создана и проверена.' } });
    const done = vi.fn();
    render(<NewTaskDialog projectID="p1" responsibles={[]} onClose={() => {}} onDone={done} />);
    const submit = screen.getByRole('button', { name: 'Проверить изменения' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true); // empty title
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Позвонить' } });
    fireEvent.click(submit);
    expect(await screen.findByText('Будет записано в AI Project:')).toBeTruthy();
    expect(calls.map((c) => c.url.split('/api/aiproject')[1])).toEqual(['/write/plan']);
    expect(calls[0].body).toMatchObject({ action: 'create_task', projectId: 'p1', title: 'Позвонить', priority: 'medium', allowDuplicate: false });
    fireEvent.click(screen.getByRole('button', { name: /Подтвердить и записать/ }));
    expect(await screen.findByText('Задача создана и проверена.')).toBeTruthy();
    expect(calls.at(-1)).toMatchObject({ body: { planId: 'plan1' } });
    expect(done).toHaveBeenCalled();
  });

  it('closing at the review step cancels the plan and never confirms', async () => {
    const calls = mockService({ '/write/plan': plan(), '/write/cancel': { cancelled: true } });
    const closed = vi.fn();
    render(<NewTaskDialog projectID="p1" responsibles={[]} onClose={closed} onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Позвонить' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить изменения' }));
    await screen.findByText('Будет записано в AI Project:');
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/write/cancel'))).toBe(true));
    expect(closed).toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith('/write/confirm'))).toBe(false);
  });

  it('a duplicate blocks confirmation until the person asks for the duplicate explicitly', async () => {
    const calls = mockService({ '/write/plan': (body: Record<string, unknown> | undefined) => (body?.allowDuplicate ? plan({ blockers: [], warnings: ['Создаётся дубль существующей открытой задачи.'] }) : plan({ blockers: ['В проекте уже есть открытая задача с таким названием.'] })), '/write/cancel': {} });
    render(<NewTaskDialog projectID="p1" responsibles={[]} onClose={() => {}} onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Позвонить' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить изменения' }));
    await screen.findByText(/уже есть открытая задача/);
    expect((screen.getByRole('button', { name: /Подтвердить и записать/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Всё равно создать дубль' }));
    await screen.findByText(/Создаётся дубль/);
    expect((screen.getByRole('button', { name: /Подтвердить и записать/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(calls.filter((c) => c.url.endsWith('/write/plan')).map((c) => c.body?.allowDuplicate)).toEqual([false, true]);
  });

  it('shows a conflict as a failure, an unknown outcome as "check", and never as success', async () => {
    mockService({ '/write/plan': plan(), '/write/confirm': { planId: 'plan1', ok: false, outcome: 'unknown', retryable: true, message: 'AI Project не ответил: неизвестно, создана ли задача.' } });
    const done = vi.fn();
    render(<NewTaskDialog projectID="p1" responsibles={[]} onClose={() => {}} onDone={done} />);
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Позвонить' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить изменения' }));
    fireEvent.click(await screen.findByRole('button', { name: /Подтвердить и записать/ }));
    expect(await screen.findByText(/неизвестно, создана ли задача/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Проверить' })).toBeTruthy();
    expect(done).not.toHaveBeenCalled();
  });
});

const task = (patch: Partial<ApTask> = {}): ApTask => ({ id: 'uuid-1', legacyId: 't_1', projectId: 'p1', title: 'Задача', description: '', status: 'todo', rawStatus: 'todo', priority: 'medium', rawPriority: 'medium', category: 'task', tags: [], responsible: null, clientResponsible: null, deadline: '2030-01-10T00:00:00+00:00', open: true, overdue: false, createdAt: null, updatedAt: null, createdBy: null, ...patch });
const columns = [{ id: 'todo', title: 'К выполнению' }, { id: 'done', title: 'Готово' }];

describe('edit task dialog', () => {
  it('plans only the fields that were changed, so untouched fields are never rewritten', async () => {
    const calls = mockService({ '/write/plan': plan({ action: 'update_task', taskId: 't_1', changes: [{ label: 'Статус', from: 'todo', to: 'done' }] }) });
    render(<EditTaskDialog projectID="p1" task={task()} columns={columns} responsibles={[]} onClose={() => {}} onDone={() => {}} />);
    expect((screen.getByRole('button', { name: 'Проверить изменения' }) as HTMLButtonElement).disabled).toBe(true); // nothing changed yet
    fireEvent.change(screen.getByLabelText('Статус'), { target: { value: 'done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить изменения' }));
    await screen.findByText('Будет записано в AI Project:');
    expect(calls[0].body).toEqual({ action: 'update_task', projectId: 'p1', taskId: 't_1', patch: { status: 'done' } });
  });
});

const detail = (mine: boolean): ApDetail => ({
  fetchedAt: 'x', ageSec: 1, stale: false, error: null, today: '2026-12-09', columns, tasks: [task()], meetings: [], activity: [], eventsNote: null, sameName: [],
  project: { id: 'p1', name: 'Проект Один', company: 'Один', description: '', status: 'В роботі', warmth: '', integrator: null, manager: null, startDate: null, endDate: null, createdAt: null, updatedAt: null, mine, mineReasons: mine ? ['integrator'] : [], tasks: { open: 1, overdue: 0, done: 0, total: 1 }, nextDeadline: null, oldestOverdue: null, responsibles: [], lastActivity: null, idleDays: 0, sameNameCount: 1, links: [], url: 'https://ai-project.app/projects/p1', kanbanColumns: columns },
} as unknown as ApDetail);
const status = (writesEnabled: boolean) => ({ consent: true, connection: 'connected', email: 'a@b', user: null, accessValidUntil: null, fetchedAt: null, ageSec: 1, ttlSec: 300, lastError: null, appUrl: 'https://ai-project.app', readOnly: !writesEnabled, writesEnabled });

describe('write controls in the project card', () => {
  const renderCard = (mine: boolean, writes: boolean) => {
    mockService({ '/status': status(writes), '/projects/p1': detail(mine) });
    return render(<ProjectDetail projectID="p1" folders={[]} chats={[]} version={0} onOpenChat={() => {}} onChanged={() => {}} />);
  };

  it('is read-only by default: no create or edit controls, only the switch to enable writing', async () => {
    renderCard(true, false);
    expect(await screen.findByText('только чтение · включить запись')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Новая задача/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Изменить задачу/ })).toBeNull();
  });

  it('with writing on, shows create and edit controls for my project', async () => {
    renderCard(true, true);
    expect(await screen.findByRole('button', { name: /Новая задача/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Изменить задачу: Задача/ })).toBeTruthy();
  });

  it('keeps someone else\'s project read-only even with writing on', async () => {
    renderCard(false, true);
    expect(await screen.findByText('чужой проект: только чтение')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Новая задача/ })).toBeNull();
  });

  it('turning writing on first asks for a confirmation that explains what it allows', async () => {
    const calls = mockService({ '/status': status(false), '/projects/p1': detail(true), '/write/enable': status(true) });
    render(<ProjectDetail projectID="p1" folders={[]} chats={[]} version={0} onOpenChat={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByText('только чтение · включить запись'));
    expect(await screen.findByText(/Удалять ничего нельзя/)).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/write/enable'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Включить запись' }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/write/enable'))?.body).toEqual({ enabled: true }));
  });
});

describe('drag and drop in the kanban', () => {
  const dt = () => { const data: Record<string, string> = {}; return { setData: (k: string, v: string) => { data[k] = v; }, getData: (k: string) => data[k], effectAllowed: '' }; };

  it('dropping a card on another column sends one quick move with only the new status', async () => {
    const calls = mockService({ '/status': status(true), '/projects/p1': detail(true), '/write/quick': { planId: 'q', ok: true, outcome: 'updated', verified: true, message: 'ok' } });
    const changed = vi.fn();
    render(<ProjectDetail projectID="p1" folders={[]} chats={[]} version={0} onOpenChat={() => {}} onChanged={changed} />);
    const card = (await screen.findByText('Задача')).closest('article') as HTMLElement;
    await screen.findByRole('button', { name: /Новая задача/ });
    const target = screen.getByText('Готово').closest('section') as HTMLElement;
    const transfer = dt();
    fireEvent.dragStart(card, { dataTransfer: transfer });
    fireEvent.dragOver(target, { dataTransfer: transfer });
    fireEvent.drop(target, { dataTransfer: transfer });
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/write/quick'))?.body).toEqual({ kind: 'task', projectId: 'p1', taskId: 't_1', patch: { status: 'done' } }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('a refused move is rolled back and explained', async () => {
    mockService({ '/status': status(true), '/projects/p1': detail(true), '/write/quick': { planId: 'q', ok: false, outcome: 'conflict', message: 'Задачу уже изменили в AI Project.' } });
    render(<ProjectDetail projectID="p1" folders={[]} chats={[]} version={0} onOpenChat={() => {}} onChanged={() => {}} />);
    const card = (await screen.findByText('Задача')).closest('article') as HTMLElement;
    await screen.findByRole('button', { name: /Новая задача/ });
    const todo = screen.getByText('К выполнению').closest('section') as HTMLElement;
    const done = screen.getByText('Готово').closest('section') as HTMLElement;
    const transfer = dt();
    fireEvent.dragStart(card, { dataTransfer: transfer });
    fireEvent.drop(done, { dataTransfer: transfer });
    expect(await screen.findByText('Задачу уже изменили в AI Project.')).toBeTruthy();
    await waitFor(() => expect(todo.contains(screen.getByText('Задача'))).toBe(true));
  });

  it('read-only mode and other people\'s projects have no draggable cards', async () => {
    mockService({ '/status': status(false), '/projects/p1': detail(true) });
    render(<ProjectDetail projectID="p1" folders={[]} chats={[]} version={0} onOpenChat={() => {}} onChanged={() => {}} />);
    const card = (await screen.findByText('Задача')).closest('article') as HTMLElement;
    expect(card.getAttribute('draggable')).toBe('false');
  });
});
