import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CRMInspector } from '@/components/CRMInspector';
import { ClientTasksPanel, filterTasks, groupOpenTasks } from '@/components/ClientTasksPanel';
import { ClientResources, formatAccess } from '@/components/ClientResources';
import { api } from '@/lib/api';
import { deadlineFromInputs, dayKey, isTaskOverdue, toBackendDate } from '@/lib/crm';
import type { ChatContext, CRMTask } from '@/lib/types';
import { makeCatalog, makeCatalogActions, makeChat, makeChatActions } from './factories';

const NOW = new Date(2026, 9, 8, 15, 0, 0); // 8 Oct 2026, 15:00 local

function at(day: number, hours = 12, minutes = 0) {
  return toBackendDate(new Date(2026, 9, day, hours, minutes));
}

function task(partial: Partial<CRMTask> & { id: string }): CRMTask {
  return { title: `Задача ${partial.id}`, isCompleted: false, ...partial };
}

describe('task dates', () => {
  it('sends ISO 8601 without milliseconds instead of Unix seconds', () => {
    expect(toBackendDate(new Date(Date.UTC(2026, 9, 8, 9, 30, 15, 250)))).toBe('2026-10-08T09:30:15Z');
  });

  it('keeps a date-only deadline at local noon and marks an explicit time', () => {
    const dateOnly = deadlineFromInputs('2026-10-08');
    expect(dateOnly?.hasExplicitTime).toBe(false);
    expect(new Date(dateOnly!.dueDate).getHours()).toBe(12);

    const timed = deadlineFromInputs('2026-10-08', '09:45');
    expect(timed?.hasExplicitTime).toBe(true);
    expect(new Date(timed!.dueDate).getMinutes()).toBe(45);

    expect(deadlineFromInputs('')).toBeUndefined();
  });

  it('treats a timed task as late once its minute passes, a dated one only after its day', () => {
    expect(isTaskOverdue({ dueDate: at(8, 10), hasExplicitTime: true, isCompleted: false }, NOW)).toBe(true);
    expect(isTaskOverdue({ dueDate: at(8, 12), hasExplicitTime: false, isCompleted: false }, NOW)).toBe(false);
    expect(isTaskOverdue({ dueDate: at(7), isCompleted: false }, NOW)).toBe(true);
    expect(isTaskOverdue({ dueDate: at(7), isCompleted: true }, NOW)).toBe(false);
  });
});

describe('task grouping and filters', () => {
  const tasks = [
    task({ id: 'late', dueDate: at(6) }),
    task({ id: 'today', dueDate: at(8, 18), hasExplicitTime: true }),
    task({ id: 'tomorrow', dueDate: at(9) }),
    task({ id: 'later', dueDate: at(30) }),
    task({ id: 'undated' }),
    task({ id: 'done', dueDate: at(8), isCompleted: true }),
  ];

  it('groups open tasks in reading order and leaves completed ones out', () => {
    expect(groupOpenTasks(filterTasks(tasks, 'open', NOW), NOW).map((group) => [group.id, group.tasks.map((item) => item.id)])).toEqual([
      ['overdue', ['late']],
      ['today', ['today']],
      ['tomorrow', ['tomorrow']],
      ['later', ['later']],
      ['undated', ['undated']],
    ]);
  });

  it('filters by deadline state', () => {
    const ids = (filter: Parameters<typeof filterTasks>[1]) => filterTasks(tasks, filter, NOW).map((item) => item.id);
    expect(ids('overdue')).toEqual(['late']);
    expect(ids('today')).toEqual(['today']);
    expect(ids('upcoming')).toEqual(['tomorrow', 'later']);
    expect(ids('undated')).toEqual(['undated']);
    expect(ids('done')).toEqual(['done']);
  });
});

describe('ClientTasksPanel', () => {
  const chat = makeChat({ id: 'chat-1', title: 'ООО Ромашка', nextAction: 'Отправить КП' });

  function renderPanel(overrides: Partial<React.ComponentProps<typeof ClientTasksPanel>> = {}) {
    const props: React.ComponentProps<typeof ClientTasksPanel> = {
      chat,
      tasks: [task({ id: 'a', title: 'Позвонить', note: 'про скидку', priority: 'high' })],
      onClose: vi.fn(),
      onCreate: vi.fn().mockResolvedValue(undefined),
      onUpdate: vi.fn().mockResolvedValue(undefined),
      onToggle: vi.fn().mockResolvedValue(undefined),
      onDelete: vi.fn().mockResolvedValue(undefined),
      onSaveNextAction: vi.fn().mockResolvedValue(undefined),
      ...overrides,
    };
    render(<ClientTasksPanel {...props} />);
    return props;
  }

  it('creates a task with date, time and priority', async () => {
    const props = renderPanel();
    fireEvent.change(screen.getByLabelText('Новая задача'), { target: { value: 'Подписать договор' } });
    fireEvent.change(screen.getAllByLabelText('Дата задачи')[0], { target: { value: '2026-10-10' } });
    fireEvent.change(screen.getAllByLabelText('Время задачи')[0], { target: { value: '14:30' } });
    fireEvent.change(screen.getAllByLabelText('Приоритет задачи')[0], { target: { value: 'medium' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));

    await waitFor(() => expect(props.onCreate).toHaveBeenCalledTimes(1));
    const input = vi.mocked(props.onCreate).mock.calls[0][0];
    expect(input).toMatchObject({ title: 'Подписать договор', hasExplicitTime: true, priority: 'medium' });
    expect(input.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  it('edits a task inline, including clearing its deadline', async () => {
    const props = renderPanel({ tasks: [task({ id: 'a', title: 'Позвонить', dueDate: at(10) })] });
    fireEvent.click(screen.getByRole('button', { name: 'Изменить «Позвонить»' }));
    fireEvent.change(screen.getByLabelText('Название задачи'), { target: { value: 'Позвонить директору' } });
    fireEvent.click(screen.getByRole('button', { name: 'Без срока' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    await waitFor(() => expect(props.onUpdate).toHaveBeenCalledTimes(1));
    expect(vi.mocked(props.onUpdate).mock.calls[0][1]).toMatchObject({ title: 'Позвонить директору', clearDueDate: true });
  });

  it('completes a task from its checkbox', () => {
    const props = renderPanel();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Выполнить «Позвонить»' }));
    expect(props.onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });

  it('keeps the next action in the panel and saves it as the chat field Focus reads', async () => {
    const props = renderPanel();
    const field = screen.getByLabelText('Следующее действие');
    expect(field).toHaveValue('Отправить КП');
    fireEvent.change(field, { target: { value: 'Созвон в пятницу' } });
    fireEvent.blur(field);
    await waitFor(() => expect(props.onSaveNextAction).toHaveBeenCalledWith({ nextAction: 'Созвон в пятницу' }));

    fireEvent.change(screen.getByLabelText('Срок следующего действия'), { target: { value: '2026-10-09' } });
    await waitFor(() => expect(props.onSaveNextAction).toHaveBeenCalledTimes(2));
    const patch = vi.mocked(props.onSaveNextAction).mock.calls[1][0];
    expect(typeof patch.nextActionDueAt).toBe('string');
  });

  it('filters the list by a calendar day', () => {
    const today = new Date();
    renderPanel({
      tasks: [
        task({ id: 'x', title: 'Сегодняшняя', dueDate: toBackendDate(new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12)) }),
        task({ id: 'y', title: 'Без даты' }),
      ],
    });
    const calendar = screen.getByLabelText('Календарь задач');
    const todayButton = within(calendar).getAllByRole('button').find((button) => button.classList.contains('today'))!;
    fireEvent.click(todayButton);
    expect(screen.getByText('Сегодняшняя')).toBeInTheDocument();
    expect(screen.queryByText('Без даты')).not.toBeInTheDocument();
    expect(dayKey(today)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('closes on Escape', () => {
    const props = renderPanel();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalled();
  });
});

describe('CRMInspector', () => {
  beforeEach(() => {
    vi.spyOn(api, 'clientAccesses').mockResolvedValue([]);
    vi.spyOn(api, 'usefulLinks').mockResolvedValue([]);
  });
  afterEach(() => vi.restoreAllMocks());

  function renderInspector(tasks: CRMTask[] = []) {
    const context: ChatContext = {
      chat: makeChat({ id: 'chat-1', title: 'ООО Ромашка', nextAction: 'Отправить КП' }),
      catalog: makeCatalog(),
      tasks,
    };
    render(
      <CRMInspector
        context={context}
        actions={makeChatActions()}
        catalogActions={makeCatalogActions()}
        onAddTask={vi.fn().mockResolvedValue(undefined)}
        onUpdateTask={vi.fn().mockResolvedValue(undefined)}
        onToggleTask={vi.fn().mockResolvedValue(undefined)}
        onDeleteTask={vi.fn().mockResolvedValue(undefined)}
        chatChoices={[]}
        primaryMeetURL=""
        onSendMeeting={vi.fn().mockResolvedValue(undefined)}
        onSaveMeetingLink={vi.fn().mockResolvedValue(undefined)}
      />,
    );
  }

  it('replaces the old tasks block with a button that opens the task panel', () => {
    renderInspector([task({ id: 'a' }), task({ id: 'b', isCompleted: true })]);
    expect(screen.queryByPlaceholderText('Новая задача')).not.toBeInTheDocument();
    const button = screen.getByRole('button', { name: /Задачи/ });
    expect(within(button).getByText('1')).toBeInTheDocument();
    expect(within(button).getByText('Отправить КП')).toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.getByRole('dialog', { name: 'Задачи' })).toBeInTheDocument();
  });

  it('unfolds details in place and keeps them out of the tab order while folded', async () => {
    renderInspector();
    const toggle = screen.getByRole('button', { name: 'Показать всё' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const details = document.getElementById('cc-details')!;
    expect(details).not.toHaveAttribute('inert');
    expect(await within(details).findByText('Доступы')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть карточку' }));
    expect(details).toHaveAttribute('inert');
  });
});

describe('ClientResources copy', () => {
  afterEach(() => vi.restoreAllMocks());

  it('formats an access the way it is pasted elsewhere', () => {
    expect(formatAccess({ id: '1', title: 'Кабинет', login: 'a@b.c', url: 'https://x.y', note: '', hasPassword: true }, 's3cret'))
      .toBe('Кабинет\nLogin: a@b.c\nPassword: s3cret\nURL: https://x.y');
  });

  it('copies every access, passwords included, with one button', async () => {
    vi.spyOn(api, 'clientAccesses').mockResolvedValue([
      { id: '1', title: 'Кабинет', login: 'lana', url: 'https://app.example', note: '', hasPassword: true },
      { id: '2', title: 'Хостинг', login: 'root', url: '', note: 'VPN', hasPassword: false },
    ]);
    vi.spyOn(api, 'usefulLinks').mockResolvedValue([]);
    vi.spyOn(api, 'clientAccessPassword').mockResolvedValue({ value: 'pw-1' });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    render(<ClientResources chatID="chat-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Скопировать все доступы' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe(
      'Кабинет\nLogin: lana\nPassword: pw-1\nURL: https://app.example\n\nХостинг\nLogin: root\nNote: VPN',
    );
    expect(screen.getAllByRole('button', { name: 'Скопировать доступ целиком' })).toHaveLength(2);
  });
});
