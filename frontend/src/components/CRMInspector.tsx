'use client';

import { useEffect, useState } from 'react';
import {
  Bookmark, CalendarDays, CalendarClock, Check, ChevronDown, ChevronUp, CircleSlash, Flag, Folder, Hash, Pencil,
  Pin, PinOff, Plus, Trash2, Undo2, X,
} from 'lucide-react';
import { FloatingPanel, InlineTextForm, MenuHeading, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import type { CatalogActions } from './WorkspaceSidebar';
import { MeetingInviteDialog } from './MeetingInviteDialog';
import { ClientResources } from './ClientResources';
import { ChatAvatar } from './ChatAvatar';
import {
  chatFolders, dateInputToSeconds, dateInputValue, folderTree, formatDueDate,
  isOverdue, lookup, PRIORITY_TITLES, statusChoices, statusOf, vocabularyTitle, VISIBILITY_TITLES,
} from '@/lib/crm';
import type { Chat, ChatContext, CRMPriority, CRMTask, CRMVocabulary } from '@/lib/types';

type Props = {
  context?: ChatContext;
  actions: ChatActions;
  catalogActions: CatalogActions;
  onAddTask: (title: string) => Promise<void>;
  onToggleTask: (task: CRMTask) => Promise<void>;
  onDeleteTask: (task: CRMTask) => Promise<void>;
  chatChoices: Chat[];
  primaryMeetURL: string;
  onSendMeeting: (chatID: string, text: string, scheduledFor?: string) => Promise<void>;
  onSaveMeetingLink: (url: string) => Promise<void>;
};

/**
 * The client card.
 *
 * Default is a clean read view: every value is shown as it stands, and an edit
 * control appears where the value is, not in a mode the whole panel has to be
 * switched into.
 */
export function CRMInspector({
  context, actions, catalogActions, onAddTask, onToggleTask, onDeleteTask,
  chatChoices, primaryMeetURL, onSendMeeting, onSaveMeetingLink,
}: Props) {
  const chat = context?.chat;
  const [note, setNote] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [saveState, setSaveState] = useState('');
  const [editingDueDate, setEditingDueDate] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [meetingOpen, setMeetingOpen] = useState(false);

  useEffect(() => {
    setNote(chat?.note ?? '');
    setNextAction(chat?.nextAction ?? '');
    setTaskTitle('');
    setEditingDueDate(false);
    setExpanded(false);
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
    <aside className={`crm-inspector ${expanded ? 'expanded' : 'compact'}`}>
      <div className="inspector-topline">
        <ChatAvatar id={chat.id} title={chat.title} fileID={chat.avatarFileID} />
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
                  <MenuSeparator />
                  {status && <InlineTextForm
                    initialValue={status.title}
                    placeholder="Переименовать статус"
                    submitLabel="Сохранить"
                    autoFocus={false}
                    onSubmit={(title) => { void catalogActions.updateStatus(status.id, { title }); close(); }}
                  />}
                  <InlineTextForm
                    placeholder="Новый статус"
                    submitLabel="Создать"
                    autoFocus={false}
                    onSubmit={(title) => void catalogActions.createStatus(title).then((next) => {
                      const created = next.statuses.find((entry) => vocabularyTitle(entry.title) === vocabularyTitle(title));
                      if (created) void save({ statusID: created.id });
                      close();
                    })}
                  />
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
                    <MenuSeparator />
                    {folders[0] && <InlineTextForm
                      initialValue={folders[0].title}
                      placeholder="Переименовать папку"
                      submitLabel="Сохранить"
                      autoFocus={false}
                      onSubmit={(title) => { void catalogActions.updateFolder(folders[0]!.id, { title }); close(); }}
                    />}
                    <InlineTextForm
                      placeholder="Новая папка"
                      submitLabel="Создать"
                      autoFocus={false}
                      onSubmit={(title) => void catalogActions.createFolder(title).then((next) => {
                        const created = next.folders.find((entry) => vocabularyTitle(entry.title) === vocabularyTitle(title));
                        if (created) void save({ projectID: created.id });
                        close();
                      })}
                    />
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
                    <MenuSeparator />
                    <InlineTextForm
                      placeholder="Новая папка"
                      submitLabel="Создать"
                      autoFocus={false}
                      onSubmit={(title) => void catalogActions.createFolder(title).then((next) => {
                        const created = next.folders.find((entry) => vocabularyTitle(entry.title) === vocabularyTitle(title));
                        if (created) void save({ additionalProjectIDs: [...chat.additionalProjectIDs, created.id] });
                        close();
                      })}
                    />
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
              onCreate={(title) => catalogActions.createVocabulary('labels', title)}
              onRename={(id, title) => catalogActions.updateVocabulary('labels', id, { title })}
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
              onCreate={(title) => catalogActions.createVocabulary('tags', title)}
              onRename={(id, title) => catalogActions.updateVocabulary('tags', id, { title })}
            />
          </Row>

          <Row label="В Фокусе" className="inspector-secondary-row">
            <button
              type="button"
              className={`toggle ${chat.isFocusPinned ? 'on' : ''}`}
              aria-pressed={chat.isFocusPinned}
              aria-label="Закрепить чат в Фокусе"
              onClick={() => void save({ isFocusPinned: !chat.isFocusPinned })}
            ><span /></button>
          </Row>

          <Row label="Архив CRM" className="inspector-secondary-row">
            <button
              type="button"
              className={`toggle ${chat.isArchived ? 'on' : ''}`}
              aria-pressed={chat.isArchived}
              aria-label="Архив MorganCRM"
              onClick={() => void save({ isArchived: !chat.isArchived })}
            ><span /></button>
          </Row>
        </Section>

        <button type="button" className="meeting-invite-trigger" onClick={() => setMeetingOpen(true)}>
          <CalendarClock size={15} /> Пригласить на встречу
        </button>

        <button
          type="button"
          className="inspector-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          {expanded ? 'Свернуть карточку' : 'Показать всё'}
        </button>

        <Section title="Следующее действие">
          <EditableText
            value={nextAction}
            onChange={setNextAction}
            onSave={(value) => value !== chat.nextAction && void save({ nextAction: value })}
            placeholder="Добавить следующее действие"
            rows={2}
          />
          <div className="due-row">
            <CalendarDays size={13} />
            {editingDueDate ? <input
              autoFocus
              type="date"
              value={dateInputValue(chat.nextActionDueAt)}
              aria-label="Срок следующего действия"
              onBlur={() => setEditingDueDate(false)}
              onChange={(event) => {
                const seconds = dateInputToSeconds(event.target.value);
                void save(seconds ? { nextActionDueAt: seconds } : { clearNextActionDueAt: true });
                setEditingDueDate(false);
              }}
            /> : <button type="button" className="inspector-read-button due-date" onClick={() => setEditingDueDate(true)}>
              {chat.nextActionDueAt ? <span className={isOverdue(chat.nextActionDueAt) ? 'overdue' : ''}>{formatDueDate(chat.nextActionDueAt)}</span> : 'Добавить срок'}
              <Pencil size={10} />
            </button>}
            {chat.nextActionDueAt && !editingDueDate && (
              <button type="button" className="ghost-icon" aria-label="Убрать срок" onClick={() => void save({ clearNextActionDueAt: true })}>
                <X size={12} />
              </button>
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
          <EditableText
            value={note}
            onChange={setNote}
            onSave={(value) => value !== chat.note && void save({ note: value })}
            placeholder="Добавить заметку"
            rows={4}
            note
          />
        </Section>

        <Section title="Тариф">
          <div className="tariff-grid">
            <EditableText value={chat.tariffName ?? ''} onSave={(value) => void save({ tariffName: value })} placeholder="Название" />
            <EditableText value={chat.tariffPrice ?? ''} onSave={(value) => void save({ tariffPrice: value })} placeholder="Цена" />
            <EditableText value={chat.tariffPeriod ?? ''} onSave={(value) => void save({ tariffPeriod: value })} placeholder="Период" />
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

        {expanded && <ClientResources chatID={chat.id} />}

        {chat.detectedProjectName && (
          <p className="inspector-footnote">
            Рабочий чат MyChatBot · проект «{chat.detectedProjectName}»
          </p>
        )}
      </div>

      <div className="inspector-save-state" aria-live="polite">{saveState}</div>
      {meetingOpen && (
        <MeetingInviteDialog
          initialChat={chat}
          chatChoices={chatChoices}
          primaryMeetURL={primaryMeetURL}
          onClose={() => setMeetingOpen(false)}
          onSend={onSendMeeting}
          onSaveLink={onSaveMeetingLink}
        />
      )}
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

function Row({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`inspector-row ${className}`}>
      <span className="inspector-row-label">{label}</span>
      <div className="inspector-row-value">{children}</div>
    </div>
  );
}

/** A CRM field stays quiet until the person decides to change it. */
function EditableText({
  value, onChange, onSave, placeholder, rows = 1, note = false,
}: {
  value: string;
  onChange?: (value: string) => void;
  onSave: (value: string) => void;
  placeholder: string;
  rows?: number;
  note?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [editing, value]);

  const finish = () => {
    setEditing(false);
    if (draft !== value) {
      onChange?.(draft);
      onSave(draft);
    }
  };

  if (!editing) {
    return (
      <button type="button" className={`inspector-read-button ${note ? 'note' : ''}`} onClick={() => setEditing(true)}>
        <span>{value || placeholder}</span>
        <Pencil size={10} />
      </button>
    );
  }

  return rows > 1 ? (
    <textarea
      autoFocus
      className={`inspector-textarea ${note ? 'note' : ''}`}
      value={draft}
      rows={rows}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { setDraft(value); setEditing(false); }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) event.currentTarget.blur();
      }}
    />
  ) : (
    <input
      autoFocus
      className="inspector-inline-input"
      value={draft}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') { setDraft(value); setEditing(false); }
      }}
    />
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

function VocabularyLine({ assigned, all, onChange, emptyHint, icon, prefix = '', onCreate, onRename }: {
  assigned: CRMVocabulary[];
  all: CRMVocabulary[];
  onChange: (ids: string[]) => void;
  emptyHint: string;
  icon: React.ReactNode;
  prefix?: string;
  onCreate: (title: string) => Promise<import('@/lib/types').CRMCatalog>;
  onRename: (id: string, title: string) => Promise<import('@/lib/types').CRMCatalog>;
}) {
  const assignedIDs = assigned.map((entry) => entry.id);
  return (
    <div className="chip-line">
      {assigned.map((entry) => (
        <span key={entry.id} className={`chip tone-${entry.color}`}>
          {icon}{prefix}{vocabularyTitle(entry.title)}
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
            <MenuSeparator />
            {assigned[0] && <InlineTextForm
              initialValue={vocabularyTitle(assigned[0].title)}
              placeholder="Переименовать"
              submitLabel="Сохранить"
              autoFocus={false}
              onSubmit={(title) => { void onRename(assigned[0]!.id, title); close(); }}
            />}
            <InlineTextForm
              placeholder={prefix ? 'Новая метка' : 'Новый ярлык'}
              submitLabel="Создать"
              autoFocus={false}
              onSubmit={(title) => void onCreate(title).then((next) => {
                const entries = prefix ? next.tags : next.labels;
                const created = entries.find((entry) => vocabularyTitle(entry.title) === vocabularyTitle(title));
                if (created) onChange([...assignedIDs, created.id]);
                close();
              })}
            />
          </div>
        )}
      />
    </div>
  );
}
