import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FocusLinks, linkHost, normalizeLinkInput } from '@/components/FocusLinks';
import { focusTaskGroups } from '@/components/FocusDashboard';
import { ProjectsWorkspace, projectChats } from '@/components/ProjectsWorkspace';
import { api } from '@/lib/api';
import type { CRMTask } from '@/lib/types';
import { makeCatalog, makeCatalogActions, makeChat, makeChatActions, makeFolder } from './factories';

afterEach(() => vi.restoreAllMocks());

describe('Focus sidebar links', () => {
  it('accepts addresses the way people paste them', () => {
    expect(normalizeLinkInput(' drive.google.com/drive/u/0 ')).toBe('https://drive.google.com/drive/u/0');
    expect(normalizeLinkInput('http://localhost:3000/x')).toBe('http://localhost:3000/x');
    expect(normalizeLinkInput('javascript:alert(1)')).toBeUndefined();
    expect(normalizeLinkInput('просто текст')).toBeUndefined();
    expect(normalizeLinkInput('word')).toBeUndefined();
    expect(linkHost('https://www.notion.so/a')).toBe('notion.so');
  });

  it('shows stored links that open in a new tab', async () => {
    vi.spyOn(api, 'focusLinks').mockResolvedValue([
      { id: 'a', title: 'Общий диск', url: 'https://drive.google.com/' },
    ]);
    render(<FocusLinks />);
    const link = await screen.findByRole('link', { name: /Общий диск/ });
    expect(link).toHaveAttribute('href', 'https://drive.google.com/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('adds a link from a bare address and keeps it in the list', async () => {
    vi.spyOn(api, 'focusLinks').mockResolvedValue([]);
    const create = vi.spyOn(api, 'createFocusLink').mockResolvedValue({ id: 'n', title: 'trello.com', url: 'https://trello.com/b/1' });
    const user = userEvent.setup();
    render(<FocusLinks />);
    await user.click(await screen.findByRole('button', { name: 'Добавить ссылку' }));
    await user.type(screen.getByLabelText('Адрес ссылки'), 'trello.com/b/1');
    await user.click(screen.getByRole('button', { name: 'Добавить' }));
    expect(create).toHaveBeenCalledWith({ url: 'https://trello.com/b/1', title: undefined });
    expect(await screen.findByRole('link', { name: /trello\.com/ })).toBeInTheDocument();
  });

  it('refuses something that is not an address without calling the server', async () => {
    vi.spyOn(api, 'focusLinks').mockResolvedValue([]);
    const create = vi.spyOn(api, 'createFocusLink');
    const user = userEvent.setup();
    render(<FocusLinks />);
    await user.click(await screen.findByRole('button', { name: 'Добавить ссылку' }));
    await user.type(screen.getByLabelText('Адрес ссылки'), 'не ссылка');
    await user.click(screen.getByRole('button', { name: 'Добавить' }));
    expect(screen.getByRole('alert')).toHaveTextContent('не похоже на адрес');
    expect(create).not.toHaveBeenCalled();
  });

  it('removes a link', async () => {
    vi.spyOn(api, 'focusLinks').mockResolvedValue([{ id: 'a', title: 'Диск', url: 'https://drive.google.com/' }]);
    const remove = vi.spyOn(api, 'deleteFocusLink').mockResolvedValue({ status: 'ok' });
    const user = userEvent.setup();
    render(<FocusLinks />);
    await user.click(await screen.findByRole('button', { name: 'Убрать Диск' }));
    expect(remove).toHaveBeenCalledWith('a');
    await waitFor(() => expect(screen.queryByRole('link', { name: /Диск/ })).not.toBeInTheDocument());
  });
});

describe('Focus tasks', () => {
  const task = (id: string, dueDate?: string, extra: Partial<CRMTask> = {}): CRMTask =>
    ({ id, title: id, dueDate, isCompleted: false, ...extra });

  it('lists every open task: overdue, today, later by date, undated', () => {
    const now = new Date('2026-10-22T12:00:00');
    const today = task('today', '2026-10-22T15:00:00');
    const groups = focusTaskGroups(
      [task('later2', '2026-11-02T10:00:00'), task('none'), task('late', '2026-10-20T10:00:00'), today,
        task('later1', '2026-10-25T10:00:00'), task('done', '2026-10-21T10:00:00', { isCompleted: true })],
      [today],
      now,
    );
    expect(groups.map((group) => [group.key, group.tasks.map((item) => item.id)])).toEqual([
      ['overdue', ['late']],
      ['today', ['today']],
      ['upcoming', ['later1', 'later2']],
      ['undated', ['none']],
    ]);
  });

  it('does not cap the list', () => {
    const many = Array.from({ length: 30 }, (_, index) => task(`t${index}`, `2026-10-${String(23 + (index % 5)).padStart(2, '0')}T10:00:00`));
    const total = focusTaskGroups(many, [], new Date('2026-10-22T12:00:00')).reduce((sum, group) => sum + group.tasks.length, 0);
    expect(total).toBe(30);
  });
});

describe('project space', () => {
  const folders = [
    makeFolder({ id: 'p', title: 'Проект' }),
    makeFolder({ id: 'sub', title: 'Подпапка', parentID: 'p' }),
    makeFolder({ id: 'other', title: 'Чужой' }),
  ];
  const chats = [
    ...Array.from({ length: 38 }, (_, index) => makeChat({
      id: `c${index}`, title: `Клиент ${index}`, projectID: index % 2 ? 'sub' : 'p',
      lastMessageAt: new Date(Date.UTC(2026, 9, 1 + (index % 20))).toISOString(),
    })),
    makeChat({ id: 'archived', title: 'Старый', projectID: 'p', isArchived: true }),
    makeChat({ id: 'elsewhere', title: 'Не наш', projectID: 'other' }),
  ];

  it('collects every chat of the branch, not just the recent ones', () => {
    const scope = new Set(['p', 'sub']);
    expect(projectChats(chats, 'p', scope, 'branch')).toHaveLength(38);
    expect(projectChats(chats, 'p', scope, 'direct')).toHaveLength(19);
    expect(projectChats(chats, 'p', scope, 'archive').map((chat) => chat.id)).toEqual(['archived']);
    expect(projectChats(chats, 'p', scope, 'branch', 'клиент 3').map((chat) => chat.id).sort()).toEqual(['c3', 'c30', 'c31', 'c32', 'c33', 'c34', 'c35', 'c36', 'c37'].sort());
  });

  it('shows the subfolders and all 38 dialogs, and files a dropped chat into a subfolder', async () => {
    const chatActions = makeChatActions();
    const catalog = makeCatalog({ folders });
    render(
      <ProjectsWorkspace
        catalog={catalog}
        chats={chats}
        lane="folder:p"
        actions={makeCatalogActions()}
        chatActions={chatActions}
        onOpenFolder={vi.fn()}
        onOpenRoot={vi.fn()}
        onOpenChat={vi.fn()}
      />,
    );
    const card = document.querySelector('.project-folder-card') as HTMLElement;
    expect(card).toHaveTextContent('Подпапка');
    const list = document.querySelector('.project-chat-list') as HTMLElement;
    expect(within(list).getAllByRole('listitem')).toHaveLength(38);
    expect(screen.getByRole('tab', { name: /Архив · 1/ })).toBeInTheDocument();

    const data = new Map<string, string>([['application/morgancrm-chat', 'c0']]);
    const dataTransfer = { types: [...data.keys()], getData: (key: string) => data.get(key) ?? '', setData: vi.fn(), dropEffect: 'move' };
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.dragOver(card, { dataTransfer });
    fireEvent.drop(card, { dataTransfer });
    expect(chatActions.patch).toHaveBeenCalledWith('c0', { projectID: 'sub' });
  });
});
