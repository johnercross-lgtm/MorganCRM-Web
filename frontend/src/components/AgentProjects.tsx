'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  ArrowLeft, ChevronRight, Download, ExternalLink, File as FileIcon, FileAudio, FilePlus, FileText, FileVideo, Folder,
  FolderKanban, FolderPlus, Image as ImageIcon, Pencil, Plug, Plus, Save, Search, Trash2, Upload, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { renderMarkdown } from '@/lib/markdown';
import type { Chat } from '@/lib/types';
import {
  PROJECT_SECTIONS, baseName, formatSize, joinPath, parentPath, sectionOf,
  type AgentBridge, type AgentEntry, type AgentFile, type AgentOverview, type AgentProject,
} from '@/lib/agents';

type Creating = 'project' | 'file' | 'folder' | undefined;
const MAX_UPLOAD_BYTES = 48 * 1024 * 1024;

function entryIcon(entry: Pick<AgentEntry, 'kind'>) {
  switch (entry.kind) {
    case 'folder': return <Folder size={15} />;
    case 'text': return <FileText size={15} />;
    case 'image': return <ImageIcon size={15} />;
    case 'audio': return <FileAudio size={15} />;
    case 'video': return <FileVideo size={15} />;
    default: return <FileIcon size={15} />;
  }
}

const dateText = (value?: string) => (value ? new Date(value).toLocaleDateString('ru', { day: 'numeric', month: 'short', year: '2-digit' }) : '');

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

type Props = {
  /** CRM chats, to show which clients a project belongs to. */
  chats?: Chat[];
  onOpenChat?: (chatID: string) => void;
  /** Open this project as soon as the list is loaded; `nonce` makes a repeat request count. */
  focus?: { name: string; nonce: number };
};

export function AgentProjects({ chats = [], onOpenChat, focus }: Props) {
  const [overview, setOverview] = useState<AgentOverview>();
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [project, setProject] = useState<string>();
  const [dir, setDir] = useState('');
  const [entries, setEntries] = useState<AgentEntry[]>([]);
  const [bridge, setBridge] = useState<AgentBridge>();
  const [openPath, setOpenPath] = useState<string>();
  const [file, setFile] = useState<AgentFile>();
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AgentEntry[]>();
  const [creating, setCreating] = useState<Creating>();
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<string>();
  const [renameValue, setRenameValue] = useState('');
  const [confirmTrash, setConfirmTrash] = useState<string>();
  const [showSystem, setShowSystem] = useState(false);
  const [preview, setPreview] = useState(true);
  const handledFocus = useRef(0);
  const [dragOver, setDragOver] = useState<string>();
  const uploadRef = useRef<HTMLInputElement>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  const say = useCallback((text: string, isError = false) => {
    window.clearTimeout(noticeTimer.current);
    if (isError) { setError(text); setNotice(''); } else { setNotice(text); setError(''); }
    noticeTimer.current = window.setTimeout(() => { setNotice(''); setError(''); }, 4_000);
  }, []);

  const loadOverview = useCallback(async () => {
    try { setOverview(await api.agentsOverview()); setLoadError(''); }
    catch (failure) { setLoadError(failure instanceof Error ? failure.message : 'Не удалось загрузить проекты.'); }
  }, [say]);

  const loadDir = useCallback(async (path: string) => {
    try { setEntries(await api.agentsList(path)); }
    catch (failure) { setEntries([]); say(failure instanceof Error ? failure.message : 'Не удалось открыть папку.', true); }
  }, [say]);

  useEffect(() => { void loadOverview(); }, [loadOverview]);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  const current = useMemo(() => overview?.projects.find((entry) => entry.path === project), [overview, project]);
  const dirty = Boolean(file?.editable && file.text !== undefined && draft !== file.text);

  const confirmDiscard = () => !dirty || window.confirm('Есть несохранённые изменения. Отбросить их?');

  const closeFile = () => { setOpenPath(undefined); setFile(undefined); setDraft(''); };

  const openProject = async (target: AgentProject) => {
    if (!confirmDiscard()) return;
    closeFile();
    setResults(undefined);
    setQuery('');
    setProject(target.path);
    setDir(target.path);
    setBridge(undefined);
    await loadDir(target.path);
    if (target.hasBridge) api.agentsBridge(target.path).then(setBridge).catch(() => undefined);
  };

  const goTo = async (path: string) => {
    setDir(path);
    setCreating(undefined);
    setRenaming(undefined);
    setConfirmTrash(undefined);
    await loadDir(path);
  };

  const openFileAt = async (path: string) => {
    if (!confirmDiscard()) return;
    setOpenPath(path);
    setFile(undefined);
    try {
      const loaded = await api.agentsFile(path);
      setFile(loaded);
      setDraft(loaded.text ?? '');
    } catch (failure) {
      closeFile();
      say(failure instanceof Error ? failure.message : 'Не удалось открыть файл.', true);
    }
  };

  const openEntry = async (entry: AgentEntry) => {
    if (entry.external) { say('Эта ссылка ведёт за пределы папки агентов, открыть её отсюда нельзя.', true); return; }
    if (entry.isDirectory) { await goTo(entry.path); return; }
    await openFileAt(entry.path);
  };

  const revealResult = async (entry: AgentEntry) => {
    const top = entry.path.split('/')[0];
    const target = overview?.projects.find((candidate) => candidate.path === top);
    if (target) {
      setProject(target.path);
      setResults(undefined);
      setQuery('');
      const parent = entry.isDirectory ? entry.path : parentPath(entry.path);
      setDir(parent);
      await loadDir(parent);
      if (target.hasBridge) api.agentsBridge(target.path).then(setBridge).catch(() => undefined);
    }
    if (!entry.isDirectory) await openFileAt(entry.path);
  };

  const refresh = useCallback(async () => {
    await Promise.all([loadOverview(), dir ? loadDir(dir) : Promise.resolve()]);
    if (project && overview?.projects.find((entry) => entry.path === project)?.hasBridge) {
      api.agentsBridge(project).then(setBridge).catch(() => undefined);
    }
  }, [dir, loadDir, loadOverview, overview, project]);

  // "Open project" from a client card.
  useEffect(() => {
    if (!focus || !overview || handledFocus.current === focus.nonce) return;
    const target = overview.projects.find((entry) => entry.name === focus.name);
    handledFocus.current = focus.nonce;
    if (target) void openProject(target);
    else say(`Папки проекта «${focus.name}» нет в Agents.`, true);
    // openProject is stable enough for a one-shot request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, overview]);

  // Search by name, after a short pause.
  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) { setResults(undefined); return undefined; }
    const timer = window.setTimeout(() => {
      api.agentsSearch(text).then(setResults).catch(() => setResults([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  // --- changes -------------------------------------------------------------

  const submitCreate = async () => {
    const name = newName.trim();
    if (!name || !creating) return;
    try {
      if (creating === 'project') {
        const created = await api.agentsCreateProject(name);
        await loadOverview();
        setCreating(undefined);
        setNewName('');
        say(`Проект «${created.name}» создан со стандартными разделами.`);
        await openProject(created);
        return;
      }
      const path = joinPath(dir, name);
      if (creating === 'folder') await api.agentsCreateFolder(path);
      else {
        await api.agentsCreateFile(path.includes('.') ? path : `${path}.md`);
      }
      setCreating(undefined);
      setNewName('');
      await refresh();
      if (creating === 'file') await openFileAt(path.includes('.') ? path : `${path}.md`);
    } catch (failure) { say(failure instanceof Error ? failure.message : 'Не получилось создать.', true); }
  };

  const submitRename = async (entry: AgentEntry) => {
    const name = renameValue.trim();
    setRenaming(undefined);
    if (!name || name === entry.name) return;
    try {
      await api.agentsMove(entry.path, joinPath(parentPath(entry.path), name));
      if (openPath === entry.path) closeFile();
      await refresh();
    } catch (failure) { say(failure instanceof Error ? failure.message : 'Не удалось переименовать.', true); }
  };

  const trash = async (path: string) => {
    setConfirmTrash(undefined);
    try {
      await api.agentsTrash(path);
      if (openPath === path || openPath?.startsWith(`${path}/`)) closeFile();
      say('Перенесено в Quarantine: ничего не удалено, вернуть можно из папки AI_Workspace/Quarantine.');
      await refresh();
    } catch (failure) { say(failure instanceof Error ? failure.message : 'Не удалось убрать.', true); }
  };

  const moveInto = async (from: string, targetDir: string) => {
    if (parentPath(from) === targetDir) return;
    try {
      await api.agentsMove(from, joinPath(targetDir, baseName(from)));
      if (openPath === from) closeFile();
      await refresh();
      say('Перенесено.');
    } catch (failure) { say(failure instanceof Error ? failure.message : 'Не удалось перенести.', true); }
  };

  const upload = async (files: FileList | File[], targetDir = dir) => {
    const list = Array.from(files);
    if (!list.length || !targetDir) return;
    let done = 0;
    for (const item of list) {
      if (item.size > MAX_UPLOAD_BYTES) { say(`«${item.name}» больше ${formatSize(MAX_UPLOAD_BYTES)}: положите его через Finder.`, true); continue; }
      try { await api.agentsUpload(targetDir, item.name, await toBase64(item)); done += 1; }
      catch (failure) { say(failure instanceof Error ? failure.message : `Не удалось загрузить «${item.name}».`, true); }
    }
    if (done) say(done === 1 ? 'Файл добавлен.' : `Добавлено файлов: ${done}.`);
    await refresh();
  };

  const save = async () => {
    if (!file || !file.editable) return;
    setSaving(true);
    try {
      const saved = await api.agentsSave(file.path, draft);
      setFile(saved);
      setDraft(saved.text ?? draft);
      say('Сохранено.');
      void loadDir(dir);
    } catch (failure) { say(failure instanceof Error ? failure.message : 'Не удалось сохранить.', true); }
    finally { setSaving(false); }
  };

  const createMissingSections = async () => {
    if (!current) return;
    const missing = PROJECT_SECTIONS.filter((section) => !current.sections.includes(section.id));
    try {
      for (const section of missing) await api.agentsCreateFolder(joinPath(current.path, section.id));
      say(missing.length ? `Добавлены разделы: ${missing.map((section) => section.title).join(', ')}.` : 'Все разделы уже есть.');
      await refresh();
    } catch (failure) { say(failure instanceof Error ? failure.message : 'Не получилось добавить разделы.', true); }
  };

  /** Backup copies (`.bak`) pile up in project roots; they go to archive/, never away. */
  const backups = useMemo(
    () => (current?.kind === 'project' && dir === project ? entries.filter((entry) => !entry.isDirectory && /\.bak/i.test(entry.name)) : []),
    [current, dir, entries, project],
  );
  const tidyBackups = async () => {
    if (!current || backups.length === 0) return;
    try {
      if (!current.sections.includes('archive')) await api.agentsCreateFolder(joinPath(current.path, 'archive'));
      for (const entry of backups) await api.agentsMove(entry.path, joinPath(current.path, 'archive', entry.name));
      say(`В архив убрано копий: ${backups.length}.`);
      await refresh();
    } catch (failure) { say(failure instanceof Error ? failure.message : 'Не удалось убрать копии.', true); }
  };

  // --- drag and drop -----------------------------------------------------------

  const onDropTo = async (event: DragEvent, targetDir: string) => {
    event.preventDefault();
    setDragOver(undefined);
    const path = event.dataTransfer.getData('text/agent-path');
    if (path) { await moveInto(path, targetDir); return; }
    if (event.dataTransfer.files.length) await upload(event.dataTransfer.files, targetDir);
  };
  const dropProps = (targetDir: string) => ({
    onDragOver: (event: DragEvent) => { event.preventDefault(); setDragOver(targetDir); },
    onDragLeave: () => setDragOver((value) => (value === targetDir ? undefined : value)),
    onDrop: (event: DragEvent) => void onDropTo(event, targetDir),
  });

  // --- pieces -------------------------------------------------------------------

  const projects = overview?.projects.filter((entry) => entry.kind === 'project') ?? [];
  const systems = overview?.projects.filter((entry) => entry.kind === 'system') ?? [];
  const crumbs = useMemo(() => {
    if (!project) return [];
    const parts = dir.split('/').filter(Boolean);
    return parts.map((part, index) => ({ name: part, path: parts.slice(0, index + 1).join('/') }));
  }, [dir, project]);
  const linkedChats = useMemo(() => (project ? chats.filter((chat) => chat.agentProject === project) : []), [chats, project]);
  const activeSection = project ? sectionOf(dir, project) : undefined;
  const view = openPath ? 'viewer' : project ? 'browser' : 'list';

  const renderProjectRow = (entry: AgentProject) => (
    <button
      key={entry.path}
      type="button"
      className={`ag-project ${project === entry.path ? 'is-active' : ''} ${dragOver === entry.path ? 'is-drop' : ''}`}
      onClick={() => void openProject(entry)}
      {...dropProps(entry.path)}
    >
      <span className="ag-project-icon"><FolderKanban size={15} /></span>
      <span className="ag-project-main">
        <strong>{entry.name}</strong>
        <small>{entry.childCount} элем.{entry.modifiedAt ? ` · ${dateText(entry.modifiedAt)}` : ''}</small>
      </span>
      {entry.hasBridge && <span className="ag-badge" title={`Мост: ${entry.bridgeServers.join(', ')}`}><Plug size={11} />{entry.bridgeServers.length}</span>}
      {entry.kind === 'project' && (
        <span className="ag-dots" title={`Разделов: ${entry.sections.length} из ${PROJECT_SECTIONS.length}`}>
          {PROJECT_SECTIONS.map((section) => <i key={section.id} className={entry.sections.includes(section.id) ? 'on' : ''} />)}
        </span>
      )}
    </button>
  );

  const renderEntry = (entry: AgentEntry) => (
    <li key={entry.path} className={`ag-entry ${openPath === entry.path ? 'is-open' : ''} ${dragOver === entry.path ? 'is-drop' : ''}`}
      draggable={!entry.external}
      onDragStart={(event) => event.dataTransfer.setData('text/agent-path', entry.path)}
      {...(entry.isDirectory && !entry.external ? dropProps(entry.path) : {})}
    >
      {renaming === entry.path ? (
        <form className="ag-inline" onSubmit={(event) => { event.preventDefault(); void submitRename(entry); }}>
          <input autoFocus value={renameValue} onChange={(event) => setRenameValue(event.target.value)} onBlur={() => void submitRename(entry)}
            onKeyDown={(event) => { if (event.key === 'Escape') setRenaming(undefined); }} aria-label="Новое имя" />
        </form>
      ) : (
        <button type="button" className="ag-entry-main" onClick={() => void openEntry(entry)} title={entry.external ? 'Ссылка вне папки агентов' : entry.path}>
          <span className={`ag-kind k-${entry.kind}`}>{entryIcon(entry)}</span>
          <span className="ag-entry-name">{entry.name}{entry.isSymlink && <em> ↗</em>}</span>
          <span className="ag-entry-meta">
            {entry.isDirectory ? (entry.childCount !== undefined ? `${entry.childCount}` : '') : formatSize(entry.size)}
            {entry.modifiedAt && <> · {dateText(entry.modifiedAt)}</>}
          </span>
        </button>
      )}
      {confirmTrash === entry.path ? (
        <span className="ag-confirm">В Quarantine?
          <button type="button" onClick={() => void trash(entry.path)}>Да</button>
          <button type="button" onClick={() => setConfirmTrash(undefined)}>Нет</button>
        </span>
      ) : (
        <span className="ag-entry-actions">
          <button type="button" title="Переименовать" aria-label={`Переименовать ${entry.name}`} onClick={() => { setRenaming(entry.path); setRenameValue(entry.name); }}><Pencil size={13} /></button>
          <button type="button" title="Показать в Finder" aria-label={`Показать ${entry.name} в Finder`} onClick={() => void api.agentsReveal(entry.path).catch((failure) => say(failure.message, true))}><ExternalLink size={13} /></button>
          <button type="button" title="В корзину (Quarantine)" aria-label={`Убрать ${entry.name}`} onClick={() => setConfirmTrash(entry.path)}><Trash2 size={13} /></button>
        </span>
      )}
    </li>
  );

  return (
    <main className={`agents-workspace ag-view-${view}`}>
      <input ref={uploadRef} type="file" multiple hidden onChange={(event) => { if (event.currentTarget.files) void upload(event.currentTarget.files); event.currentTarget.value = ''; }} />

      {/* ── Projects ─────────────────────────────────────────────── */}
      <aside className="ag-list">
        <header className="ag-list-head">
          <div><p className="ag-eyebrow">MORGAN CRM · АГЕНТЫ</p><h1>Проекты</h1></div>
          <button type="button" className="ag-icon" title="Новый проект" aria-label="Новый проект" onClick={() => { setCreating('project'); setNewName(''); }}><Plus size={16} /></button>
        </header>
        <label className="ag-search"><Search size={13} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти файл или папку" aria-label="Поиск" />
          {query && <button type="button" aria-label="Очистить" onClick={() => setQuery('')}><X size={12} /></button>}
        </label>
        {creating === 'project' && (
          <form className="ag-new" onSubmit={(event) => { event.preventDefault(); void submitCreate(); }}>
            <input autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Название проекта" aria-label="Название проекта" />
            <button type="submit" disabled={!newName.trim()}>Создать</button>
            <button type="button" onClick={() => setCreating(undefined)} aria-label="Отмена"><X size={13} /></button>
            <small>Создам бриф, мост, документы, базу знаний, артефакты и архив.</small>
          </form>
        )}
        <div className="ag-list-scroll">
          {!overview && !loadError && <p className="ag-muted">Загружаю…</p>}
          {loadError && <p className="ag-muted ag-pad" role="alert">{loadError}</p>}
          {projects.map(renderProjectRow)}
          {systems.length > 0 && (
            <>
              <button type="button" className="ag-group" onClick={() => setShowSystem((value) => !value)} aria-expanded={showSystem}>
                <ChevronRight size={12} className={showSystem ? 'open' : ''} />Служебные папки · {systems.length}
              </button>
              {showSystem && systems.map(renderProjectRow)}
            </>
          )}
          {(overview?.looseFiles.length ?? 0) > 0 && (
            <>
              <p className="ag-group-title">Файлы в корне · {overview?.looseFiles.length}</p>
              {overview?.looseFiles.map((entry) => (
                <button key={entry.path} type="button" className={`ag-loose ${openPath === entry.path ? 'is-active' : ''}`} onClick={() => { setProject(undefined); void openFileAt(entry.path); }}>
                  <span className={`ag-kind k-${entry.kind}`}>{entryIcon(entry)}</span><span>{entry.name}</span>
                </button>
              ))}
            </>
          )}
        </div>
        {overview && <footer className="ag-root" title={overview.rootPath}>{overview.rootPath}</footer>}
      </aside>

      {/* ── One project ──────────────────────────────────────────── */}
      <section className="ag-browser" {...(project ? dropProps(dir) : {})}>
        {results ? (
          <>
            <header className="ag-head"><button type="button" className="ag-back" onClick={() => setQuery('')}><ArrowLeft size={15} /></button><h2>Результаты: «{query.trim()}»</h2></header>
            <ul className="ag-entries">
              {results.length === 0 && <li className="ag-muted">Ничего не найдено.</li>}
              {results.map((entry) => (
                <li key={entry.path} className="ag-entry">
                  <button type="button" className="ag-entry-main" onClick={() => void revealResult(entry)}>
                    <span className={`ag-kind k-${entry.kind}`}>{entryIcon(entry)}</span>
                    <span className="ag-entry-name">{entry.name}</span>
                    <span className="ag-entry-meta">{parentPath(entry.path)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : !project ? (
          <div className="ag-empty"><FolderKanban size={30} /><strong>Выберите проект слева</strong><span>Здесь его бриф, мост, документы, база знаний и артефакты. Файлы можно перетаскивать и добавлять.</span></div>
        ) : (
          <>
            <header className="ag-head">
              <button type="button" className="ag-back" onClick={() => { if (confirmDiscard()) { closeFile(); setProject(undefined); } }} aria-label="К проектам"><ArrowLeft size={15} /></button>
              <div className="ag-title"><h2>{project}</h2>
                <nav className="ag-crumbs" aria-label="Путь">
                  {crumbs.map((crumb, index) => (
                    <span key={crumb.path}>{index > 0 && <ChevronRight size={11} />}
                      <button type="button" onClick={() => void goTo(crumb.path)} {...dropProps(crumb.path)}>{crumb.name}</button></span>
                  ))}
                </nav>
              </div>
              <div className="ag-tools">
                <button type="button" title="Новый файл" aria-label="Новый файл" onClick={() => { setCreating('file'); setNewName(''); }}><FilePlus size={15} /></button>
                <button type="button" title="Новая папка" aria-label="Новая папка" onClick={() => { setCreating('folder'); setNewName(''); }}><FolderPlus size={15} /></button>
                <button type="button" title="Загрузить файлы" aria-label="Загрузить файлы" onClick={() => uploadRef.current?.click()}><Upload size={15} /></button>
                <button type="button" title="Показать в Finder" aria-label="Показать в Finder" onClick={() => void api.agentsReveal(dir).catch((failure) => say(failure.message, true))}><ExternalLink size={15} /></button>
              </div>
            </header>

            {linkedChats.length > 0 && (
              <div className="ag-clients" aria-label="Клиенты проекта">
                <span>Клиент:</span>
                {linkedChats.map((chat) => (
                  <button key={chat.id} type="button" onClick={() => onOpenChat?.(chat.id)} title="Открыть чат в CRM">{chat.title}</button>
                ))}
              </div>
            )}

            {current?.kind === 'project' && (
              <div className="ag-tabs" role="tablist" aria-label="Разделы проекта">
                <button type="button" role="tab" aria-selected={!activeSection && dir === project} className={!activeSection && dir === project ? 'is-active' : ''} onClick={() => void goTo(project!)} {...dropProps(project!)}>Обзор</button>
                {PROJECT_SECTIONS.map((section) => {
                  const exists = current.sections.includes(section.id);
                  return (
                    <button
                      key={section.id}
                      type="button"
                      role="tab"
                      aria-selected={activeSection === section.id}
                      className={`${activeSection === section.id ? 'is-active' : ''} ${exists ? '' : 'is-missing'}`}
                      title={exists ? section.hint : `${section.hint} — раздела ещё нет`}
                      onClick={() => (exists ? void goTo(joinPath(project!, section.id)) : void api.agentsCreateFolder(joinPath(project!, section.id)).then(refresh).catch((failure) => say(failure.message, true)))}
                      {...(exists ? dropProps(joinPath(project!, section.id)) : {})}
                    >{section.title}{!exists && <Plus size={10} />}</button>
                  );
                })}
              </div>
            )}

            {creating && creating !== 'project' && (
              <form className="ag-new" onSubmit={(event) => { event.preventDefault(); void submitCreate(); }}>
                <input autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} placeholder={creating === 'file' ? 'Имя файла (например, заметки.md)' : 'Имя папки'} aria-label="Имя" />
                <button type="submit" disabled={!newName.trim()}>Создать</button>
                <button type="button" onClick={() => setCreating(undefined)} aria-label="Отмена"><X size={13} /></button>
              </form>
            )}

            {bridge && (dir === project || activeSection === 'bridge') && (
              <section className="ag-bridge" aria-label="Мост проекта">
                <h3><Plug size={13} />Мост MCP</h3>
                {bridge.servers.map((server) => (
                  <div key={server.name} className="ag-server">
                    <strong>{server.name}</strong>
                    <code>{server.command} {server.args.map(baseName).join(' ')}</code>
                    <div className="ag-chips">
                      {server.connectionNames.map((name) => <span key={name} className="ag-chip">{name}</span>)}
                      {server.connectionsFile && <span className={`ag-chip ${server.connectionsExist ? 'ok' : 'bad'}`}>{server.connectionsExist ? 'подключения найдены' : 'файл подключений не найден'}</span>}
                    </div>
                  </div>
                ))}
                {bridge.file && <button type="button" className="ag-link" onClick={() => void openFileAt(bridge.file!)}>Открыть .mcp.json</button>}
                <small className="ag-muted">Токены скрыты и в браузер не передаются.</small>
              </section>
            )}

            {current?.kind === 'project' && dir === project && current.sections.length < PROJECT_SECTIONS.length && (
              <div className="ag-hint">
                Не хватает разделов: {PROJECT_SECTIONS.filter((section) => !current.sections.includes(section.id)).map((section) => section.title).join(', ')}.
                <button type="button" onClick={() => void createMissingSections()}>Добавить недостающие</button>
              </div>
            )}

            {backups.length > 0 && (
              <div className="ag-hint">
                В корне проекта {backups.length} резервн. копий (.bak).
                <button type="button" onClick={() => void tidyBackups()}>Убрать в архив</button>
              </div>
            )}

            <ul className={`ag-entries ${dragOver === dir ? 'is-drop' : ''}`}>
              {entries.length === 0 && <li className="ag-muted">Здесь пусто. Перетащите файлы сюда или нажмите «Загрузить».</li>}
              {entries.map(renderEntry)}
            </ul>
          </>
        )}
      </section>

      {/* ── File ─────────────────────────────────────────────────── */}
      <section className="ag-viewer">
        {!openPath ? (
          <div className="ag-empty"><FileText size={28} /><strong>Файл не открыт</strong><span>Откройте файл, чтобы прочитать или поправить его.</span></div>
        ) : !file ? (
          <p className="ag-muted ag-pad">Открываю…</p>
        ) : (
          <>
            <header className="ag-head">
              <button type="button" className="ag-back" onClick={() => { if (confirmDiscard()) closeFile(); }} aria-label="Закрыть файл"><ArrowLeft size={15} /></button>
              <div className="ag-title"><h2>{file.name}{dirty && <em className="ag-dirty"> ●</em>}</h2><small>{file.path} · {formatSize(file.size)}{file.modifiedAt ? ` · ${dateText(file.modifiedAt)}` : ''}</small></div>
              <div className="ag-tools">
                {/\.(md|markdown)$/i.test(file.name) && file.text !== undefined && (
                  <button type="button" className="ag-tool-text" onClick={() => setPreview((value) => !value)} aria-pressed={preview}>{preview ? 'Править' : 'Просмотр'}</button>
                )}
                {file.editable && <button type="button" className="ag-primary" disabled={!dirty || saving} onClick={() => void save()}><Save size={14} />{saving ? 'Сохраняю…' : 'Сохранить'}</button>}
                {file.kind !== 'text' || !file.masked ? <a className="ag-tool" href={api.agentsRawURL(file.path, true)} title="Скачать" aria-label="Скачать"><Download size={15} /></a> : null}
                <button type="button" title="Показать в Finder" aria-label="Показать в Finder" onClick={() => void api.agentsReveal(file.path).catch((failure) => say(failure.message, true))}><ExternalLink size={15} /></button>
                <button type="button" title="В корзину (Quarantine)" aria-label="Убрать файл" onClick={() => setConfirmTrash(file.path)}><Trash2 size={15} /></button>
                <button type="button" title="Закрыть" aria-label="Закрыть" className="ag-close" onClick={() => { if (confirmDiscard()) closeFile(); }}><X size={15} /></button>
              </div>
            </header>
            {confirmTrash === file.path && <div className="ag-hint">Убрать «{file.name}» в Quarantine? <button type="button" onClick={() => void trash(file.path)}>Да, убрать</button><button type="button" onClick={() => setConfirmTrash(undefined)}>Отмена</button></div>}
            {file.masked && <div className="ag-hint">Токены и ключи скрыты, файл только для чтения. Править такие файлы нужно в Finder.</div>}
            {file.truncated && <div className="ag-hint">Файл большой: показано начало, править его здесь нельзя.</div>}
            <div className="ag-body">
              {file.kind === 'text' && file.text !== undefined && /\.(md|markdown)$/i.test(file.name) && preview ? (
                <article className="ag-markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(draft) }} />
              ) : file.kind === 'text' && file.text !== undefined ? (
                <textarea
                  className="ag-editor"
                  value={draft}
                  readOnly={!file.editable}
                  spellCheck={false}
                  aria-label={`Содержимое ${file.name}`}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void save(); } }}
                />
              ) : file.kind === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="ag-media" src={api.agentsRawURL(file.path)} alt={file.name} />
              ) : file.kind === 'pdf' ? (
                <iframe className="ag-frame" src={api.agentsRawURL(file.path)} title={file.name} />
              ) : file.kind === 'audio' ? (
                <audio className="ag-player no-swipe" src={api.agentsRawURL(file.path)} controls />
              ) : file.kind === 'video' ? (
                <video className="ag-media no-swipe" src={api.agentsRawURL(file.path)} controls />
              ) : (
                <div className="ag-empty"><FileIcon size={28} /><strong>Предпросмотра нет</strong><span>Этот тип файла лучше открыть в своей программе.</span>
                  <a className="ag-link" href={api.agentsRawURL(file.path, true)}>Скачать</a></div>
              )}
            </div>
          </>
        )}
      </section>

      {(notice || error) && <div className={`ag-toast ${error ? 'bad' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}</div>}
    </main>
  );
}
