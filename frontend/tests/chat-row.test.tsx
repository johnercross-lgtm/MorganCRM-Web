import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ChatRow } from '@/components/ChatRow';
import { makeCatalog, makeChat, makeChatActions, makeFolder, makeStatus, makeVocabulary } from './factories';

const catalog = makeCatalog({
  folders: [makeFolder({ id: 'f1', title: 'Home Fort', color: 'teal' })],
  statuses: [
    makeStatus({ id: 'needs-action', title: 'Требует действия', role: 'needsAction', color: 'orange' }),
    makeStatus({ id: 'none', title: 'Без статуса', role: 'none' }),
  ],
  tags: [makeVocabulary({ id: 't1', title: 'Лид' })],
  labels: [makeVocabulary({ id: 'l1', title: 'VIP', color: 'purple' })],
});

describe('chat row', () => {
  it('carries the CRM state a glance has to answer', () => {
    render(<ChatRow
      chat={makeChat({
        id: '1', title: 'Клиника Life', preview: 'Пришлите договор', unreadCount: 3,
        statusID: 'needs-action', projectID: 'f1', tagIDs: ['t1'], labelIDs: ['l1'],
        priority: 'high', hasNote: true, hasOpenTask: true,
      })}
      catalog={catalog}
      actions={makeChatActions()}
      active={false}
      onOpen={() => undefined}
    />);

    expect(screen.getByText('Клиника Life')).toBeInTheDocument();
    expect(screen.getByText('Пришлите договор')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Требует действия')).toBeInTheDocument();
    expect(screen.getByText('Home Fort')).toBeInTheDocument();
    expect(screen.getByText('VIP')).toBeInTheDocument();
    expect(screen.getByText('#Лид')).toBeInTheDocument();
    expect(screen.getByLabelText('Есть заметка')).toBeInTheDocument();
    expect(screen.getByLabelText('Есть задача')).toBeInTheDocument();
  });

  it('stays quiet when a chat carries no CRM metadata', () => {
    render(<ChatRow
      chat={makeChat({ id: '2', statusID: 'none' })}
      catalog={catalog}
      actions={makeChatActions()}
      active={false}
      onOpen={() => undefined}
    />);
    expect(document.querySelector('.chat-row-meta')).toBeNull();
  });

  it('opens the same actions from the button and from a right click', async () => {
    const actions = makeChatActions();
    render(<ChatRow
      chat={makeChat({ id: '3', title: 'Клиент', visibility: 'included' })}
      catalog={catalog}
      actions={actions}
      active={false}
      onOpen={() => undefined}
    />);

    await userEvent.click(screen.getByRole('button', { name: 'Действия: Клиент' }));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('Статус…')).toBeInTheDocument();
    expect(within(menu).getByText('Папка…')).toBeInTheDocument();
    expect(within(menu).getByText('Убрать из MorganCRM')).toBeInTheDocument();
  });

  it('changes a status through the row menu', async () => {
    const actions = makeChatActions();
    render(<ChatRow
      chat={makeChat({ id: '4', title: 'Клиент', statusID: 'none' })}
      catalog={catalog}
      actions={actions}
      active={false}
      onOpen={() => undefined}
    />);
    await userEvent.click(screen.getByRole('button', { name: 'Действия: Клиент' }));
    await userEvent.click(screen.getByText('Статус…'));
    await userEvent.click(screen.getByText('Требует действия'));
    expect(actions.patch).toHaveBeenCalledWith('4', { statusID: 'needs-action' });
  });

  it('adds an undecided chat to the CRM without touching Telegram', async () => {
    const actions = makeChatActions();
    render(<ChatRow
      chat={makeChat({ id: '5', title: 'Новый', visibility: 'undecided' })}
      catalog={catalog}
      actions={actions}
      active={false}
      onOpen={() => undefined}
    />);
    await userEvent.click(screen.getByRole('button', { name: 'Действия: Новый' }));
    await userEvent.click(screen.getByText('Добавить в MorganCRM'));
    expect(actions.setVisibility).toHaveBeenCalledWith(['5'], 'included');
  });

  it('pins a chat to Focus from the row', async () => {
    const actions = makeChatActions();
    render(<ChatRow
      chat={makeChat({ id: '6', title: 'Клиент' })}
      catalog={catalog}
      actions={actions}
      active={false}
      onOpen={() => undefined}
    />);
    await userEvent.click(screen.getByRole('button', { name: 'Действия: Клиент' }));
    await userEvent.click(screen.getByText('Добавить в Фокус'));
    expect(actions.patch).toHaveBeenCalledWith('6', { isFocusPinned: true });
  });
});
