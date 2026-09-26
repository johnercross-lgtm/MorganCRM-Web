import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { WorkspaceSidebar } from '@/components/WorkspaceSidebar';
import { makeCatalog, makeCatalogActions, makeChat, makeChatActions, makeFolder, makeStatus, makeVocabulary } from './factories';

function renderSidebar(overrides: Partial<Parameters<typeof WorkspaceSidebar>[0]> = {}) {
  const chatActions = makeChatActions();
  const catalogActions = makeCatalogActions();
  const props = {
    chats: [makeChat({ id: '1', title: 'Клиент Один' })],
    catalog: makeCatalog({
      folders: [
        makeFolder({ id: 'clients', title: 'Клиенты', chatCount: 4, unreadCount: 2 }),
        makeFolder({ id: 'contracts', title: 'Договоры', parentID: 'clients' }),
      ],
      statuses: [makeStatus({ id: 'in-progress', title: 'В работе', chatCount: 3 })],
      tags: [makeVocabulary({ id: 'lead', title: 'Лид' })],
      labels: [],
      lanes: { working: 12, unread: 5, waiting: 2, archived: 1, unsorted: 7, excluded: 3, focusPinned: 1 },
    }),
    lane: 'all',
    search: '',
    connected: true,
    chatsLoading: false,
    chatActions,
    catalogActions,
    onLane: () => undefined,
    onSearch: () => undefined,
    onOpenChat: () => undefined,
    ...overrides,
  };
  render(<WorkspaceSidebar {...props} />);
  return { chatActions, catalogActions };
}

describe('CRM navigation', () => {
  it('shows the working lanes with their counts', () => {
    renderSidebar();
    const nav = screen.getByRole('navigation', { name: 'Разделы MorganCRM' });
    expect(within(nav).getByRole('button', { name: /^Все рабочие/ })).toHaveTextContent('12');
    expect(within(nav).getByRole('button', { name: /^Исключённые/ })).toHaveTextContent('3');
    // The triage lane carries the number of chats still waiting to be sorted.
    expect(within(nav).getByRole('button', { name: /^Не разобраны/ })).toHaveTextContent('7');
  });

  it('renders the folder tree with subfolders and counts', () => {
    renderSidebar();
    expect(screen.getByRole('button', { name: /^Договоры/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Клиенты/ })).toHaveTextContent('4');
  });

  it('selects a folder as its own destination', async () => {
    const lanes: string[] = [];
    renderSidebar({ onLane: (lane) => lanes.push(lane) });
    await userEvent.click(screen.getByRole('button', { name: /^Клиенты/ }));
    expect(lanes).toEqual(['folder:clients']);
  });

  it('creates a folder straight from the section heading', async () => {
    const { catalogActions } = renderSidebar();
    await userEvent.click(screen.getByRole('button', { name: 'Новая папка' }));
    await userEvent.type(screen.getByLabelText('Название папки'), 'Новый клиент');
    await userEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(catalogActions.createFolder).toHaveBeenCalledWith('Новый клиент');
  });

  it('offers rename, subfolder and delete on a folder', async () => {
    const { catalogActions } = renderSidebar();
    await userEvent.click(screen.getByRole('button', { name: 'Действия с папкой Клиенты' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('Переименовать')).toBeInTheDocument();
    expect(within(menu).getByText('Удалить папку')).toBeInTheDocument();
    await userEvent.click(within(menu).getByText('Новая подпапка'));
    await userEvent.type(screen.getByLabelText('Название подпапки'), 'Акты');
    await userEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(catalogActions.createFolder).toHaveBeenCalledWith('Акты', 'clients');
  });

  it('renames a folder in place without leaving the sidebar', async () => {
    const { catalogActions } = renderSidebar();
    await userEvent.click(screen.getByRole('button', { name: 'Действия с папкой Клиенты' }));
    await userEvent.click(screen.getByText('Переименовать'));
    const field = screen.getByLabelText('Название папки');
    await userEvent.clear(field);
    await userEvent.type(field, 'Ключевые клиенты');
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(catalogActions.updateFolder).toHaveBeenCalledWith('clients', { title: 'Ключевые клиенты' });
  });

  it('makes a status a destination and lets it be renamed', async () => {
    const lanes: string[] = [];
    const { catalogActions } = renderSidebar({ onLane: (lane) => lanes.push(lane) });
    await userEvent.click(screen.getByRole('button', { name: /^В работе/ }));
    expect(lanes).toEqual(['status:in-progress']);

    await userEvent.click(screen.getByRole('button', { name: 'Действия со статусом В работе' }));
    await userEvent.click(screen.getByText('Переименовать'));
    const field = screen.getByLabelText('Название статуса');
    await userEvent.clear(field);
    await userEvent.type(field, 'В процессе');
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(catalogActions.updateStatus).toHaveBeenCalledWith('in-progress', { title: 'В процессе' });
  });

  it('will not offer to delete a built-in status', async () => {
    renderSidebar({
      catalog: makeCatalog({
        statuses: [makeStatus({ id: 'done', title: 'Выполнено', role: 'done', isSystem: true })],
        lanes: { working: 0, unread: 0, waiting: 0, archived: 0, unsorted: 0, excluded: 0, focusPinned: 0 },
      }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Действия со статусом Выполнено' }));
    expect(screen.queryByText('Удалить статус')).not.toBeInTheDocument();
    expect(screen.getByText(/нельзя удалить|не удалить|переименовать или скрыть/)).toBeInTheDocument();
  });

  it('creates a tag from its own section', async () => {
    const { catalogActions } = renderSidebar();
    await userEvent.click(screen.getByRole('button', { name: 'Новая метка' }));
    await userEvent.type(screen.getByLabelText('Название метки'), 'Срочно');
    await userEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(catalogActions.createVocabulary).toHaveBeenCalledWith('tags', 'Срочно');
  });

  it('explains an empty working list instead of showing nothing', () => {
    renderSidebar({ chats: [] });
    expect(document.querySelector('.sidebar-empty')?.textContent)
      .toMatch(/Не разобраны|пока нет чатов|Ни один чат/);
  });
});
