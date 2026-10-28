'use client';

import { useEffect, useState } from 'react';
import {
  Bookmark, CalendarClock, ChevronDown, ChevronRight, CircleSlash, Flag, Folder, Hash, ListTodo, Pencil,
  Pin, PinOff, Sparkles, Undo2, X,
} from 'lucide-react';
import { FloatingPanel, InlineTextForm, MenuHeading, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import type { CatalogActions } from './WorkspaceSidebar';
import { MeetingInviteDialog } from './MeetingInviteDialog';
import { ClientResources } from './ClientResources';
import { ChatAvatar } from './ChatAvatar';
import { ClientTasksPanel } from './ClientTasksPanel';
import {
  chatFolders, folderTree, formatDueDate, formatTaskDue, isTaskOverdue,
  lookup, PRIORITY_TITLES, statusChoices, statusOf, vocabularyTitle, VISIBILITY_TITLES,
} from '@/lib/crm';
import type { Chat, ChatContext, CRMPriority, CRMTask, CRMTaskInput, CRMVocabulary } from '@/lib/types';

type Props = {
  context?: ChatContext;
  actions: ChatActions;
  catalogActions: CatalogActions;
  onAddTask: (input: CRMTaskInput & { title: string }) => Promise<void>;
  onUpdateTask: (task: CRMTask, input: CRMTaskInput) => Promise<void>;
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
 * The compact card keeps what is needed in every conversation (status, folder,
 * priority, labels, tasks, a meeting). "Показать всё" unfolds the rest with a
 * height transition instead of switching the panel into another layout.
 */
export function CRMInspector({
  context, actions, catalogActions, onAddTask, onUpdateTask, onToggleTask, onDeleteTask,
  chatChoices, primaryMeetURL, onSendMeeting, onSaveMeetingLink,
}: Props) {
  const chat = context?.chat;
  const [note, setNote] = useState('');
  const [saveState, setSaveState] = useState('');
  const [expanded, setExpanded] = useState(false);
  // Details mount on first unfold and then stay, so collapsing can animate.
  const [detailsMounted, setDetailsMounted] = useState(false);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [tasksOpen, setTasksOpen] = useState(false);

  useEffect(() => {
    setNote(chat?.note ?? '');
  }, [chat?.id, chat?.note]);

  useEffect(() => {
    setExpanded(false);
    setDetailsMounted(false);
    setTasksOpen(false);
  }, [chat?.id]);

  if (!context || !chat) {
    return (
      <aside className="cc-theme client-card client-card-empty">
        <div className="cc-empty-icon"><Folder size={20} /></div>
        <strong>Карточка клиента</strong>
        <p>Выберите диалог, чтобы увидеть статус, папки, заметки и задачи.</p>
      </aside>
    );
  }

  const { catalog, tasks } = context;
  /** Rejects on failure, for callers that show their own error. */
  const persist = async (patch: Record<string, unknown>) => {
    setSaveState('Сохраняю…');
    try {
      await actions.patch(chat.id, patch);
      setSaveState('Сохранено');
      window.setTimeout(() => setSaveState(''), 1_600);
    } catch (error) {
      setSaveState(error instanceof Error ? error.message : 'Не удалось сохранить');
      throw error;
    }
  };
  /** Fire-and-forget: the failure is already shown in the save state line. */
  const save = (patch: Record<string, unknown>) => persist(patch).catch(() => undefined);

  const status = statusOf(chat, catalog.statuses);
  const folders = chatFolders(chat, catalog.folders);
  const tags = lookup(catalog.tags, chat.tagIDs);
  const labels = lookup(catalog.labels, chat.labelIDs);
  const openTasks = tasks.filter((task) => !task.isCompleted);
  const overdueTasks = openTasks.filter((task) => isTaskOverdue(task));
  const nextTask = [...openTasks]
    .filter((task) => task.dueDate)
    .sort((left, right) => String(left.dueDate).localeCompare(String(right.dueDate)))[0];
  const nextAction = chat.nextAction?.trim();
  const nextActionOverdue = isTaskOverdue({ dueDate: chat.nextActionDueAt, isCompleted: false });

  const toggleExpanded = () => {
    setDetailsMounted(true);
    setExpanded((current) => !current);
  };

  return (
    <aside className={`cc-theme client-card ${expanded ? 'expanded' : ''}`} aria-label="Карточка клиента">
      <div className="cc-scroll">
        <section className="cc-section">
          <h3 className="cc-heading">Основное</h3>
          <div className="cc-rows">
            <Row label="Папка">
              <div className="cc-chip-line">
                <PickerButton
                  label={folders[0]?.title ?? 'Без папки'}
                  tone={folders[0]?.color}
                  icon={<Folder size={12} />}
                  render={(close) => (
                    <div className="menu-panel">
                      <MenuHeading>Основная папка</MenuHeading>
                      <MenuItem label="Без папки" icon={<CircleSlash size={13} />} onClick={() => { void save({ clearProject: true }); close(); }} />
                      {folderTree(catalog.folders, new Set()).map(({ folder, depth }) => (
                        <MenuItem
                          key={folder.id}
                          label={`${'  '.repeat(depth)}${folder.title}`}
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
                  <span key={folder.id} className={`cc-chip tone-${folder.color}`}>
                    <span>{folder.title}</span>
                    <button type="button" aria-label={`Убрать из «${folder.title}»`}
                      onClick={() => void save({ additionalProjectIDs: chat.additionalProjectIDs.filter((id) => id !== folder.id) })}>
                      <X size={10} />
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
                            label={`${'  '.repeat(depth)}${folder.title}`}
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

            <Row label="Статус">
              <PickerButton
                label={status?.title ?? 'Без статуса'}
                tone={status?.color}
                dot={Boolean(status)}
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
                icon={<Flag size={12} className={`priority-${chat.priority}`} />}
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
          </div>
        </section>

        <button
          type="button"
          className={`cc-tasks-button ${overdueTasks.length || nextActionOverdue ? 'alert' : ''}`}
          onClick={() => setTasksOpen(true)}
          aria-haspopup="dialog"
        >
          <span className="cc-tasks-button-icon"><ListTodo size={16} /></span>
          <span className="cc-tasks-button-copy">
            <strong>
              Задачи
              {openTasks.length > 0 && <em>{openTasks.length}</em>}
              {overdueTasks.length > 0 && <em className="alert">{overdueTasks.length} просроч.</em>}
            </strong>
            {nextAction ? (
              <small className={nextActionOverdue ? 'overdue' : ''}>
                <Sparkles size={11} />
                <span>{nextAction}</span>
                {chat.nextActionDueAt && <b>· {formatDueDate(chat.nextActionDueAt)}</b>}
              </small>
            ) : nextTask ? (
              <small><span>{nextTask.title}</span><b>· {formatTaskDue(nextTask)}</b></small>
            ) : (
              <small>{openTasks.length ? 'Без сроков' : 'Планируйте дела и дедлайны клиента'}</small>
            )}
          </span>
          <ChevronRight size={15} className="cc-tasks-button-chevron" />
        </button>

        <button type="button" className="cc-secondary-button" onClick={() => setMeetingOpen(true)}>
          <CalendarClock size={15} /> Пригласить на встречу
        </button>

        <button
          type="button"
          className="cc-expand"
          aria-expanded={expanded}
          aria-controls="cc-details"
          onClick={toggleExpanded}
        >
          <ChevronDown size={15} className="cc-expand-chevron" />
          <span>{expanded ? 'Свернуть карточку' : 'Показать всё'}</span>
        </button>

        <div id="cc-details" className="cc-details" inert={!expanded}>
          <div className="cc-details-inner">
            {detailsMounted && (
              <>
                <div className="cc-identity">
                  <ChatAvatar id={chat.id} title={chat.title} fileID={chat.avatarFileID} />
                  <div>
                    <strong>{chat.title}</strong>
                    {chat.username && <a href={`https://t.me/${chat.username}`} target="_blank" rel="noreferrer">@{chat.username}</a>}
                  </div>
                  <span className={`cc-visibility ${chat.visibility}`}>
                    {VISIBILITY_TITLES[chat.visibility]}
                    {chat.visibilitySource === 'automatic' && <em title="Определено по названию чата (правило MyChatBot)"> · по правилу</em>}
                  </span>
                </div>

                <section className="cc-section">
                  <div className="cc-rows">
                    <Row label="В Фокусе">
                      <Switch on={chat.isFocusPinned} label="Закрепить чат в Фокусе" onToggle={() => void save({ isFocusPinned: !chat.isFocusPinned })} />
                    </Row>
                    <Row label="Архив CRM">
                      <Switch on={chat.isArchived} label="Архив MorganCRM" onToggle={() => void save({ isArchived: !chat.isArchived })} />
                    </Row>
                    <Row label="В CRM">
                      {chat.visibility === 'included' ? (
                        <button type="button" className="cc-pill" onClick={() => void actions.setVisibility([chat.id], 'excluded')}>
                          <CircleSlash size={12} /> Убрать из CRM
                        </button>
                      ) : (
                        <button type="button" className="cc-pill" onClick={() => void actions.setVisibility([chat.id], 'included')}>
                          <Undo2 size={12} /> Вернуть в CRM
                        </button>
                      )}
                    </Row>
                  </div>
                </section>

                <section className="cc-section">
                  <div className="cc-heading-row">
                    <h3 className="cc-heading">Заметка</h3>
                    <button
                      type="button"
                      className={`cc-tag-button ${chat.isNoteFocusPinned ? 'on' : ''}`}
                      disabled={!note.trim()}
                      title={chat.isNoteFocusPinned ? 'Убрать заметку из Фокуса' : 'Показывать заметку в Фокусе'}
                      onClick={() => void save({ isNoteFocusPinned: !chat.isNoteFocusPinned })}
                    >
                      {chat.isNoteFocusPinned ? <PinOff size={12} /> : <Pin size={12} />}
                      {chat.isNoteFocusPinned ? 'В Фокусе' : 'В Фокус'}
                    </button>
                  </div>
                  <EditableText
                    value={note}
                    onChange={setNote}
                    onSave={(value) => value !== chat.note && void save({ note: value })}
                    placeholder="Добавить заметку"
                    rows={4}
                    note
                  />
                </section>

                <section className="cc-section">
                  <h3 className="cc-heading">Тариф</h3>
                  <div className="cc-tariff">
                    <EditableText label="Название" value={chat.tariffName ?? ''} onSave={(value) => void save({ tariffName: value })} placeholder="—" />
                    <EditableText label="Цена" value={chat.tariffPrice ?? ''} onSave={(value) => void save({ tariffPrice: value })} placeholder="—" />
                    <EditableText label="Период" value={chat.tariffPeriod ?? ''} onSave={(value) => void save({ tariffPeriod: value })} placeholder="—" />
                  </div>
                </section>

                <ClientResources chatID={chat.id} />

                {chat.detectedProjectName && (
                  <p className="cc-footnote">Рабочий чат MyChatBot · проект «{chat.detectedProjectName}»</p>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="cc-save-state" aria-live="polite">{saveState}</div>

      {tasksOpen && (
        <ClientTasksPanel
          chat={chat}
          tasks={tasks}
          onClose={() => setTasksOpen(false)}
          onCreate={onAddTask}
          onUpdate={onUpdateTask}
          onToggle={onToggleTask}
          onDelete={onDeleteTask}
          onSaveNextAction={persist}
        />
      )}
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

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="cc-row">
      <span className="cc-row-label">{label}</span>
      <div className="cc-row-value">{children}</div>
    </div>
  );
}

function Switch({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" role="switch" className={`cc-switch ${on ? 'on' : ''}`} aria-checked={on} aria-label={label} onClick={onToggle}>
      <span />
    </button>
  );
}

/** A CRM field stays quiet until the person decides to change it. */
function EditableText({
  value, onChange, onSave, placeholder, rows = 1, note = false, label,
}: {
  value: string;
  onChange?: (value: string) => void;
  onSave: (value: string) => void;
  placeholder: string;
  rows?: number;
  note?: boolean;
  label?: string;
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

  const caption = label && <small className="cc-field-label">{label}</small>;

  if (!editing) {
    return (
      <button
        type="button"
        className={`cc-field ${note ? 'note' : ''} ${value ? '' : 'empty'}`}
        onClick={() => setEditing(true)}
        aria-label={label ? `${label}: ${value || 'не указано'}` : undefined}
      >
        {caption}
        <span className="cc-field-value">{value || placeholder}</span>
        <Pencil size={11} className="cc-field-pencil" />
      </button>
    );
  }

  const keys = (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Escape') { setDraft(value); setEditing(false); }
    if (event.key === 'Enter' && (rows === 1 || event.metaKey || event.ctrlKey)) event.currentTarget.blur();
  };

  return (
    <div className={`cc-field editing ${note ? 'note' : ''}`}>
      {caption}
      {rows > 1 ? (
        <textarea autoFocus value={draft} rows={rows} placeholder={placeholder} aria-label={label ?? placeholder}
          onChange={(event) => setDraft(event.target.value)} onBlur={finish} onKeyDown={keys} />
      ) : (
        <input autoFocus value={draft} placeholder={placeholder} aria-label={label ?? placeholder}
          onChange={(event) => setDraft(event.target.value)} onBlur={finish} onKeyDown={keys} />
      )}
    </div>
  );
}

/** A value that reads as text until it is clicked, then offers its choices. */
function PickerButton({ label, tone, icon, hint, dot = false, compact = false, render }: {
  label: string;
  tone?: string;
  icon?: React.ReactNode;
  hint?: string;
  dot?: boolean;
  compact?: boolean;
  render: (close: () => void) => React.ReactNode;
}) {
  const menu = useAnchoredMenu();
  return (
    <>
      <button
        type="button"
        className={`cc-pill ${compact ? 'compact' : ''} ${compact && label.length > 1 ? 'wide' : ''} ${tone ? `tone-${tone} toned` : ''}`}
        title={hint ?? label}
        aria-label={hint ?? label}
        aria-haspopup="menu"
        aria-expanded={Boolean(menu.at)}
        onClick={(event) => menu.openBelow(event.currentTarget)}
      >
        {dot && <span className="dot" />}
        {icon}
        <span className="cc-pill-label">{label}</span>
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
    <div className="cc-chip-line">
      {assigned.map((entry) => (
        <span key={entry.id} className={`cc-chip tone-${entry.color}`}>
          {icon}<span>{prefix}{vocabularyTitle(entry.title)}</span>
          <button type="button" aria-label={`Убрать «${entry.title}»`} onClick={() => onChange(assignedIDs.filter((id) => id !== entry.id))}>
            <X size={10} />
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
