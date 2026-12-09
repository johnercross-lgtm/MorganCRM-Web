'use client';

import { createAgentProjectForChat } from '@/lib/project-flow';
import { agentFolderNameFromChat, crmFolderNameFromChat } from '@/lib/project-names';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import {
  Bookmark, CalendarClock, ChevronDown, ChevronRight, CircleSlash, Copy, Flag, Folder, Hash, ListTodo, Pencil,
  Pin, PinOff, Share2, Sparkles, Undo2, X,
} from 'lucide-react';
import { FloatingPanel, InlineTextForm, MenuHeading, MenuItem, MenuSeparator, useAnchoredMenu } from './ui/Menu';
import type { ChatActions } from './ChatMenu';
import type { CatalogActions } from './WorkspaceSidebar';
import { CatalogPicker, type PickerItem } from './CatalogPicker';
import { MeetingInviteDialog } from './MeetingInviteDialog';
import { ClientResources } from './ClientResources';
import { ChatAvatar } from './ChatAvatar';
import { ClientTasksPanel } from './ClientTasksPanel';
import { AiProjectChatPanel } from './AiProjectChatPanel';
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
  const folderItems: PickerItem[] = folderTree(catalog.folders, new Set()).map(({ folder }) => {
    const names: string[] = [];
    for (let at: typeof folder | undefined = folder, guard = 0; at && guard < 8; guard += 1) {
      names.unshift(at.title);
      at = at.parentID ? catalog.folders.find((entry) => entry.id === at!.parentID) : undefined;
    }
    return { id: folder.id, title: folder.title, color: folder.color, depth: names.length - 1, path: names.join(' / '), count: folder.chatCount };
  });
  /** Ticks a folder on or off. The first one ticked is the main one; removing it promotes the next. */
  const toggleFolder = async (id: string) => {
    const ids = folders.map((folder) => folder.id);
    const next = ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
    if (next.length === 0) await save({ clearProject: true, additionalProjectIDs: [] });
    else await save({ projectID: next[0], additionalProjectIDs: next.slice(1) });
  };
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
                {folders.map((folder, index) => (
                  <span key={folder.id} className={`cc-chip tone-${folder.color}`} title={index === 0 ? 'Основная папка' : 'Дополнительная папка'}>
                    <Folder size={10} />
                    <span>{folder.title}</span>
                    <button type="button" aria-label={`Убрать из «${folder.title}»`} onClick={() => void toggleFolder(folder.id)}>
                      <X size={10} />
                    </button>
                  </span>
                ))}
                <PickerButton
                  compact={folders.length > 0}
                  label={folders.length ? '+' : 'Без папки'}
                  hint={folders.length ? 'Папки' : 'Выбрать папку'}
                  icon={folders.length ? undefined : <Folder size={12} />}
                  render={(close) => (
                    <CatalogPicker
                      heading="Папки"
                      mode="multi"
                      kind="folder"
                      items={folderItems}
                      selected={folders.map((folder) => folder.id)}
                      primaryID={chat.projectID}
                      onToggle={(id) => void toggleFolder(id)}
                      onPrimary={(id) => void save({ projectID: id, additionalProjectIDs: folders.map((folder) => folder.id).filter((entry) => entry !== id) })}
                      createNoun="папку"
                      suggestion={crmFolderNameFromChat(chat)}
                      onCreate={async (title) => {
                        const next = await catalogActions.createFolder(title);
                        const created = next.folders.find((entry) => vocabularyTitle(entry.title) === vocabularyTitle(title));
                        if (created) await toggleFolder(created.id);
                      }}
                      onClose={close}
                    />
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
                  <CatalogPicker
                    heading="Статус"
                    mode="single"
                    kind="dot"
                    items={statusChoices(chat, catalog).map((option) => ({ id: option.id, title: option.title, color: option.color, count: option.chatCount }))}
                    selected={chat.statusID ? [chat.statusID] : []}
                    onToggle={(id) => void save({ statusID: id })}
                    createNoun="статус"
                    onCreate={async (title) => {
                      const next = await catalogActions.createStatus(title);
                      const created = next.statuses.find((entry) => vocabularyTitle(entry.title) === vocabularyTitle(title));
                      if (created) await save({ statusID: created.id });
                    }}
                    onClose={close}
                  />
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

        <AiProjectChatPanel chat={chat} catalogFolders={catalog.folders} />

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
                    {chat.username && <UsernameLine username={chat.username} />}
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

                <section className="cc-section">
                  <h3 className="cc-heading">MCP</h3>
                  <EditableText
                    value={chat.mcp ?? ''}
                    onSave={(value) => value !== (chat.mcp ?? '') && void save({ mcp: value })}
                    placeholder="MCP-мост, сервер или ссылка клиента"
                    rows={2}
                  />
                </section>

                <AgentProjectLink value={chat.agentProject ?? ''} chat={chat} folderTitles={folders.map((folder) => folder.title)} onSave={(value) => void save({ agentProject: value })} onCreated={(name) => void save({ agentProject: name })} />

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

/** Which Agents project folder belongs to this client; the list comes from the local-only Agents API. */
function AgentProjectLink({ value, chat, folderTitles, onSave, onCreated }: {
  value: string; chat: Chat; folderTitles: string[]; onSave: (value: string) => void; onCreated: (name: string) => void;
}) {
  const [names, setNames] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const load = useCallback(() => {
    api.agentsOverview()
      .then((overview) => setNames(overview.projects.filter((entry) => entry.kind === 'project').map((entry) => entry.name)))
      .catch(() => setNames(undefined));
  }, []);
  useEffect(() => { load(); }, [load]);
  // The Agents folder is only offered in the local window; elsewhere the link is shown, not edited.
  if (!names && !value) return null;
  const options = names ?? [];
  const all = value && !options.includes(value) ? [value, ...options] : options;
  const suggested = agentFolderNameFromChat(chat);

  const createFromChat = async () => {
    setBusy(true); setNote('');
    try {
      const result = await createAgentProjectForChat(chat, async () => undefined, folderTitles);
      onCreated(result.name);
      load();
      setNote(result.created ? 'Папка проекта создана.' : 'Такая папка уже была — привязал.');
      window.dispatchEvent(new CustomEvent('morgancrm:agent-project', { detail: { name: result.name } }));
    } catch (reason) {
      setNote(reason instanceof Error ? reason.message : 'Не удалось создать папку.');
    } finally { setBusy(false); }
  };

  return (
    <section className="cc-section">
      <h3 className="cc-heading">Проект агентов</h3>
      <div className="cc-agent-link">
        <select value={value} disabled={!names} onChange={(event) => onSave(event.target.value)} aria-label="Проект агентов">
          <option value="">Не привязан</option>
          {all.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        {value && names && (
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('morgancrm:agent-project', { detail: { name: value } }))}>Открыть</button>
        )}
      </div>
      {!value && names && suggested && (
        <button type="button" className="cc-agent-create" disabled={busy} onClick={() => void createFromChat()} title={`Создать папку «${suggested}» с брифом из CRM`}>
          {busy ? 'Создаю…' : `＋ Создать папку проекта «${suggested.length > 34 ? `${suggested.slice(0, 33)}…` : suggested}»`}
        </button>
      )}
      {note && <p className="cc-agent-note" role="status">{note}</p>}
    </section>
  );
}

/** The Telegram @username, openable, copyable and shareable. */
function UsernameLine({ username }: { username: string }) {
  const [note, setNote] = useState('');
  const handle = `@${username}`;
  const link = `https://t.me/${username}`;
  const say = (text: string) => { setNote(text); window.setTimeout(() => setNote(''), 1_500); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(handle); say('Скопировано'); }
    catch {
      const field = document.createElement('textarea');
      field.value = handle;
      field.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(field);
      field.select();
      const ok = document.execCommand('copy');
      field.remove();
      say(ok ? 'Скопировано' : 'Не удалось');
    }
  };
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: handle, text: handle, url: link }); } catch { /* cancelled */ }
      return;
    }
    try { await navigator.clipboard.writeText(link); say('Ссылка скопирована'); } catch { say('Не удалось'); }
  };
  return (
    <span className="cc-username">
      <a href={link} target="_blank" rel="noreferrer">{handle}</a>
      <button type="button" onClick={() => void copy()} title="Копировать ник" aria-label="Копировать ник"><Copy size={12} /></button>
      <button type="button" onClick={() => void share()} title="Переслать ник" aria-label="Переслать ник"><Share2 size={12} /></button>
      {note && <em>{note}</em>}
    </span>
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

function VocabularyLine({ assigned, all, onChange, emptyHint, icon, prefix = '', onCreate }: {
  assigned: CRMVocabulary[];
  all: CRMVocabulary[];
  onChange: (ids: string[]) => void;
  emptyHint: string;
  icon: React.ReactNode;
  prefix?: string;
  onCreate: (title: string) => Promise<import('@/lib/types').CRMCatalog>;
  onRename?: (id: string, title: string) => Promise<import('@/lib/types').CRMCatalog>;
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
          <CatalogPicker
            heading={prefix ? 'Метки' : 'Ярлыки'}
            mode="multi"
            kind="dot"
            items={all.map((entry) => ({ id: entry.id, title: vocabularyTitle(entry.title), color: entry.color, count: entry.chatCount }))}
            selected={assignedIDs}
            onToggle={(id) => onChange(assignedIDs.includes(id) ? assignedIDs.filter((entry) => entry !== id) : [...assignedIDs, id])}
            createNoun={prefix ? 'метку' : 'ярлык'}
            onCreate={async (title) => {
              const next = await onCreate(title);
              const entries = prefix ? next.tags : next.labels;
              const created = entries.find((entry) => vocabularyTitle(entry.title) === vocabularyTitle(title));
              if (created) onChange([...assignedIDs, created.id]);
            }}
            onClose={close}
          />
        )}
      />
    </div>
  );
}
