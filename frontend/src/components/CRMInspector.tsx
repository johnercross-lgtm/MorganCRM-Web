'use client';

import { useEffect, useState } from 'react';
import {
  Bookmark, CalendarDays, Check, CircleSlash, Flag, Folder, Hash, Pencil,
  Pin, PinOff, Plus, Trash2, Undo2, X,
} from 'lucide-react';
import { FloatingPanel, MenuHeading, MenuItem, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import {
  chatFolders, dateInputToSeconds, dateInputValue, folderTree, formatDueDate, initials,
  isOverdue, lookup, PRIORITY_TITLES, statusChoices, statusOf, VISIBILITY_TITLES,
} from '@/lib/crm';
import type { ChatContext, CRMPriority, CRMTask, CRMVocabulary } from '@/lib/types';

type Props = {
  context?: ChatContext;
  actions: ChatActions;
  onAddTask: (title: string) => Promise<void>;
  onToggleTask: (task: CRMTask) => Promise<void>;
  onDeleteTask: (task: CRMTask) => Promise<void>;
};

/**
 * The client card.
 *
 * Default is a clean read view: every value is shown as it stands, and an edit
 * control appears where the value is, not in a mode the whole panel has to be
 * switched into.
 */
export function CRMInspector({ context, actions, onAddTask, onToggleTask, onDeleteTask }: Props) {
  const chat = context?.chat;
  const [note, setNote] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [saveState, setSaveState] = useState('');

  useEffect(() => {
    setNote(chat?.note ?? '');
    setNextAction(chat?.nextAction ?? '');
    setTaskTitle('');
  }, [chat?.id, chat?.note, chat?.nextAction]);

  if (!context || !chat) {
    return (
      <aside className="crm-inspector inspector-empty">
        <div className="inspector-empty-icon"><Folder size={20} /></div>
        <strong>Карточка клиента</strong>
        <p>Выберите диалог, чтобы увидеть статус, папки, заметки и задачи.</p>
      </aside>
    );
  }

  const { catalog, tasks } = context;
  const save = async (patch: Record<string, unknown>) => {
    setSaveState('Сохраняю…');
    try {
      await actions.patch(chat.id, patch);
      setSaveState('Сохранено');
      window.setTimeout(() => setSaveState(''), 1_600);
    } catch (error) {
      setSaveState(error instanceof Error ? error.message : 'Не удалось сохранить');
    }
  };

  const status = statusOf(chat, catalog.statuses);
  const folders = chatFolders(chat, catalog.folders);
  const tags = lookup(catalog.tags, chat.tagIDs);
  const labels = lookup(catalog.labels, chat.labelIDs);
  const openTasks = tasks.filter((task) => !task.isCompleted);

  return (
    <aside className="crm-inspector">
      <div className="inspector-topline">
        <span className={`chat-avatar avatar-2`}>{initials(chat.title)}</span>
        <div>
          <small>КАРТОЧКА КЛИЕНТА</small>
          <strong>{chat.title}</strong>
          {chat.username && <a className="inspector-handle" href={`https://t.me/${chat.username}`} target="_blank" rel="noreferrer">@{chat.username}</a>}
        </div>
      </div>

      <div className="inspector-scroll">
        <div className={`visibility-bar ${chat.visibility}`}>
          <span>{VISIBILITY_TITLES[chat.visibility]}</span>
          {chat.visibilitySource === 'automatic' && <em title="Определено по названию чата (правило MyChatBot)">по правилу</em>}
          {chat.visibility === 'included' ? (
            <button type="button" onClick={() => void actions.setVisibility([chat.id], 'excluded')}>
              <CircleSlash size={12} /> Убрать
            </button>
          ) : (
            <button type="button" onClick={() => void actions.setVisibility([chat.id], 'included')}>
              <Undo2 size={12} /> В CRM
            </button>
          )}
        </div>

        <Section title="Основное">
          <Row label="Статус">
            <PickerButton
              label={status?.title ?? 'Без статуса'}
              tone={status?.color}
              render={(close) => (
                <div className="menu-panel">
                  <MenuHeading>Статус</MenuHeading>
                  {statusChoices(chat, catalog).map((option) => (
                    <MenuItem
                      key={option.id}
                      label={option.title}
                      icon={<span className={`dot tone-${option.color} ${option.id === chat.statusID ? 'chosen' : ''}`} />}
                      onClick={() => { void save({ statusID: option.id }); close(); }}
                    />
                  ))}
                </div>
              )}
            />
          </Row>

          <Row label="Приоритет">
            <PickerButton
              label={PRIORITY_TITLES[chat.priority]}
              icon={<Flag size={11} className={`priority-${chat.priority}`} />}
              render={(close) => (
                <div className="menu-panel">
                  <MenuHeading>Приоритет</MenuHeading>
                  {(Object.keys(PRIORITY_TITLES) as CRMPriority[]).map((priority) => (
                    <MenuItem
                      key={priority}
                      label={PRIORITY_TITLES[priority]}
                      icon={<Flag size={13} className={chat.priority === priority ? 'chosen-icon' : ''} />}
                      onClick={() => { void save({ priority }); close(); }}
                    />
                  ))}
                </div>
              )}
            />
          </Row>

          <Row label="Папка">
            <div className="chip-line">
              <PickerButton
                label={folders[0]?.title ?? 'Без папки'}
                tone={folders[0]?.color}
                icon={<Folder size={11} />}
                render={(close) => (
                  <div className="menu-panel">
                    <MenuHeading>Основная папка</MenuHeading>
                    <MenuItem label="Без папки" icon={<CircleSlash size={13} />} onClick={() => { void save({ clearProject: true }); close(); }} />
                    {folderTree(catalog.folders, new Set()).map(({ folder, depth }) => (
                      <MenuItem
                        key={folder.id}
                        label={`${'  '.repeat(depth)}${folder.title}`}
                        icon={<Folder size={13} className={chat.projectID === folder.id ? 'chosen-icon' : ''} />}
                        onClick={() => { void save({ projectID: folder.id }); close(); }}
                      />
                    ))}
                  </div>
                )}
              />
              {folders.slice(1).map((folder) => (
                <span key={folder.id} className={`chip tone-${folder.color}`}>
                  {folder.title}
                  <button type="button" aria-label={`Убрать из «${folder.title}»`}
                    onClick={() => void save({ additionalProjectIDs: chat.additionalProjectIDs.filter((id) => id !== folder.id) })}>
                    <X size={9} />
                  </button>
                </span>
              ))}
              <PickerButton
                compact
                label="+"
                hint="Добавить папку"
                render={(close) => (
                  <div className="menu-panel">
                    <MenuHeading>Добавить в папку</MenuHeading>
                    {folderTree(catalog.folders, new Set())
                      .filter(({ folder }) => folder.id !== chat.projectID && !chat.additionalProjectIDs.includes(folder.id))
                      .map(({ folder, depth }) => (
                        <MenuItem
                          key={folder.id}
                          label={`${'  '.repeat(depth)}${folder.title}`}
                          icon={<Folder size={13} />}
                          onClick={() => { void save({ additionalProjectIDs: [...chat.additionalProjectIDs, folder.id] }); close(); }}
                        />
                      ))}
                  </div>
                )}
              />
            </div>
          </Row>

          <Row label="Ярлыки">
            <VocabularyLine
              icon={<Bookmark size={10} />}
              assigned={labels}
              all={catalog.labels}
              onChange={(ids) => void save({ labelIDs: ids })}
              emptyHint="Добавить ярлык"
            />
          </Row>

          <Row label="Метки">
            <VocabularyLine
              icon={<Hash size={10} />}
              assigned={tags}
              all={catalog.tags}
              onChange={(ids) => void save({ tagIDs: ids })}
              emptyHint="Добавить метку"
              prefix="#"
            />
          </Row>

          <Row label="В Фокусе">
            <button
              type="button"
              className={`toggle ${chat.isFocusPinned ? 'on' : ''}`}
              aria-pressed={chat.isFocusPinned}
              aria-label="Закрепить чат в Фокусе"
              onClick={() => void save({ isFocusPinned: !chat.isFocusPinned })}
            ><span /></button>
          </Row>

          <Row label="Архив CRM">
            <button
              type="button"
              className={`toggle ${chat.isArchived ? 'on' : ''}`}
              aria-pressed={chat.isArchived}
              aria-label="Архив MorganCRM"
              onClick={() => void save({ isArchived: !chat.isArchived })}
            ><span /></button>
          </Row>
        </Section>

        <Section title="Следующее действие">
          <textarea
            className="inspector-textarea"
            value={nextAction}
            rows={2}
            placeholder="Что нужно сделать дальше?"
            onChange={(event) => setNextAction(event.target.value)}
            onBlur={() => nextAction !== chat.nextAction && void save({ nextAction })}
          />
          <div className="due-row">
            <CalendarDays size={13} />
            <input
              type="date"
              value={dateInputValue(chat.nextActionDueAt)}
              aria-label="Срок следующего действия"
              onChange={(event) => {
                const seconds = dateInputToSeconds(event.target.value);
                void save(seconds ? { nextActionDueAt: seconds } : { clearNextActionDueAt: true });
              }}
            />
            {chat.nextActionDueAt && (
              <>
                <span className={isOverdue(chat.nextActionDueAt) ? 'overdue' : ''}>{formatDueDate(chat.nextActionDueAt)}</span>
                <button type="button" className="ghost-icon" aria-label="Убрать срок" onClick={() => void save({ clearNextActionDueAt: true })}>
                  <X size={12} />
                </button>
              </>
            )}
          </div>
        </Section>

        <Section
          title="Заметка"
          action={
            <button
              type="button"
              className={`pin-button ${chat.isNoteFocusPinned ? 'on' : ''}`}
              disabled={!note.trim()}
              title={chat.isNoteFocusPinned ? 'Убрать заметку из Фокуса' : 'Показывать заметку в Фокусе'}
              onClick={() => void save({ isNoteFocusPinned: !chat.isNoteFocusPinned })}
            >
              {chat.isNoteFocusPinned ? <PinOff size={12} /> : <Pin size={12} />}
              {chat.isNoteFocusPinned ? 'В Фокусе' : 'В Фокус'}
            </button>
          }
        >
          <textarea
            className="inspector-textarea note"
            value={note}
            rows={4}
            placeholder="Важный контекст о клиенте…"
            onChange={(event) => setNote(event.target.value)}
            onBlur={() => note !== chat.note && void save({ note })}
          />
        </Section>

        <Section title="Тариф">
          <div className="tariff-grid">
            <input defaultValue={chat.tariffName ?? ''} placeholder="Название" aria-label="Название тарифа"
              onBlur={(event) => event.target.value !== (chat.tariffName ?? '') && void save({ tariffName: event.target.value })} />
            <input defaultValue={chat.tariffPrice ?? ''} placeholder="Цена" aria-label="Цена"
              onBlur={(event) => event.target.value !== (chat.tariffPrice ?? '') && void save({ tariffPrice: event.target.value })} />
            <input defaultValue={chat.tariffPeriod ?? ''} placeholder="Период" aria-label="Период"
              onBlur={(event) => event.target.value !== (chat.tariffPeriod ?? '') && void save({ tariffPeriod: event.target.value })} />
          </div>
        </Section>

        <Section title="Задачи" action={<span className="task-total">{openTasks.length}</span>}>
          <div className="inspector-tasks">
            {tasks.length === 0 && <p className="muted-line">Задач нет</p>}
            {tasks.map((task) => (
              <div key={task.id} className={`inspector-task ${task.isCompleted ? 'done' : ''}`}>
                <button type="button" className="task-check" aria-label="Выполнено" onClick={() => void onToggleTask(task)}>
                  {task.isCompleted && <Check size={11} />}
                </button>
                <span className="task-title">{task.title}</span>
                {task.dueDate && (
                  <time className={isOverdue(task.dueDate) && !task.isCompleted ? 'overdue' : ''}>{formatDueDate(task.dueDate)}</time>
                )}
                <button type="button" className="ghost-icon" aria-label="Удалить задачу" onClick={() => void onDeleteTask(task)}>
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
          <form
            className="task-add-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!taskTitle.trim()) return;
              void onAddTask(taskTitle.trim());
              setTaskTitle('');
            }}
          >
            <input value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} placeholder="Новая задача" aria-label="Новая задача" />
            <button type="submit" aria-label="Создать задачу"><Plus size={14} /></button>
          </form>
        </Section>

        {chat.detectedProjectName && (
          <p className="inspector-footnote">
            Рабочий чат MyChatBot · проект «{chat.detectedProjectName}»
          </p>
        )}
      </div>

      <div className="inspector-save-state" aria-live="polite">{saveState}</div>
    </aside>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="inspector-section">
      <div className="inspector-section-heading"><span>{title}</span>{action}</div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="inspector-row">
      <span className="inspector-row-label">{label}</span>
      <div className="inspector-row-value">{children}</div>
    </div>
  );
}

/** A value that reads as text until it is clicked, then offers its choices. */
function PickerButton({ label, tone, icon, hint, compact = false, render }: {
  label: string;
  tone?: string;
  icon?: React.ReactNode;
  hint?: string;
  compact?: boolean;
  render: (close: () => void) => React.ReactNode;
}) {
  const menu = useAnchoredMenu();
  return (
    <>
      <button
        type="button"
        className={`value-button ${compact ? 'compact' : ''} ${tone ? `tone-${tone}` : ''}`}
        title={hint ?? label}
        aria-label={hint ?? label}
        onClick={(event) => menu.openBelow(event.currentTarget)}
      >
        {icon}
        <span>{label}</span>
        {!compact && <Pencil size={10} className="value-pencil" />}
      </button>
      {menu.at && <FloatingPanel at={menu.at} onClose={menu.close}>{render(menu.close)}</FloatingPanel>}
    </>
  );
}

function VocabularyLine({ assigned, all, onChange, emptyHint, icon, prefix = '' }: {
  assigned: CRMVocabulary[];
  all: CRMVocabulary[];
  onChange: (ids: string[]) => void;
  emptyHint: string;
  icon: React.ReactNode;
  prefix?: string;
}) {
  const assignedIDs = assigned.map((entry) => entry.id);
  return (
    <div className="chip-line">
      {assigned.map((entry) => (
        <span key={entry.id} className={`chip tone-${entry.color}`}>
          {icon}{prefix}{entry.title}
          <button type="button" aria-label={`Убрать «${entry.title}»`} onClick={() => onChange(assignedIDs.filter((id) => id !== entry.id))}>
            <X size={9} />
          </button>
        </span>
      ))}
      <PickerButton
        compact
        label={assigned.length ? '+' : emptyHint}
        hint={emptyHint}
        render={(close) => (
          <div className="menu-panel">
            <MenuHeading>{emptyHint}</MenuHeading>
            {all.filter((entry) => !assignedIDs.includes(entry.id)).length === 0 && (
              <div className="menu-empty">Всё уже добавлено. Создать новую можно в левой панели.</div>
            )}
            {all.filter((entry) => !assignedIDs.includes(entry.id)).map((entry) => (
              <MenuItem
                key={entry.id}
                label={entry.title}
                icon={<span className={`dot tone-${entry.color}`} />}
                onClick={() => { onChange([...assignedIDs, entry.id]); close(); }}
              />
            ))}
          </div>
        )}
      />
    </div>
  );
}
