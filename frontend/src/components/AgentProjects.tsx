'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import {
  ArrowLeft, ChevronRight, Download, ExternalLink, File as FileIcon, FileAudio, FilePlus, FileText, FileVideo, Folder,
  FolderKanban, FolderPlus, Image as ImageIcon, Merge, Pencil, Tag, Plug, Plus, Save, Search, Trash2, Upload, X,
  ListPlus, MessageSquareText, Copy,
} from 'lucide-react';
import { copyText } from '@/lib/azerothShare';
import { api } from '@/lib/api';
import { OperationCard, type Operation } from './OperationCard';
import { renderMarkdown } from '@/lib/markdown';
import type { Chat } from '@/lib/types';
import { BulkProjectsDialog } from './BulkProjectsDialog';
import { createAgentProjectForChat } from '@/lib/project-flow';
import { agentFolderNameFromChat, searchChats } from '@/lib/project-names';
import {
  PROJECT_SECTIONS, baseName, folderNameFromTitle, formatSize, joinPath, parentPath, rankChatsForProject, rankProjectsForMerge, sectionOf,
  type AgentBridge, type AgentMergeMode, type AgentMergePreview, type AgentEntry, type AgentFile, type AgentOverview, type AgentProject, type AgentReferences,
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
  /** Link a client to a project after the folder was named after its chat. */
  onLinkChat?: (chatID: string, project: string) => Promise<void> | void;
  /** Open this project as soon as the list is loaded; `nonce` makes a repeat request count. */
  focus?: { name: string; nonce: number };
};

// macOS stores folder names decomposed (NFD); chat links are composed (NFC).
const sameName = (a?: string | null, b?: string | null) => !!a && !!b && a.normalize('NFC') === b.normalize('NFC');

export function AgentProjects({ chats = [], onOpenChat, onLinkChat, focus }: Props) {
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
  const [createChat, setCreateChat] = useState<Chat>();
  const [pickingChat, setPickingChat] = useState(false);
  const [pickQuery, setPickQuery] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [listFilter, setListFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [renaming, setRenaming] = useState<string>();
  const [renameValue, setRenameValue] = useState('');
  const [confirmTrash, setConfirmTrash] = useState<string>();
  const [showSystem, setShowSystem] = useState(false);
  const [preview, setPreview] = useState(true);
  const handledFocus = useRef(0);
  const [naming, setNaming] = useState(false);
  const [chatQuery, setChatQuery] = useState('');
  const [pickedChat, setPickedChat] = useState<Chat>();
  const [refs, setRefs] = useState<AgentReferences>();
  const [renaming_, setRenamingProject] = useState(false);
  const [merging, setMerging] = useState(false);
  const [mergeQuery, setMergeQuery] = useState('');
  const [mergeTarget, setMergeTarget] = useState<string>();
  const [mergeMode, setMergeMode] = useState<AgentMergeMode>('merge');
  const [mergePreview, setMergePreview] = useState<AgentMergePreview>();
  const [mergeBusy, setMergeBusy] = useState(false);
  const [operation, setOperation] = useState<Operation>();
  const stopRequested = useRef(false);
  const uploadAbort = useRef<AbortController | undefined>(undefined);
  const jobID = useRef<string | undefined>(undefined);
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
    const target = overview.projects.find((entry) => sameName(entry.name, focus.name));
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
        let created;
        if (createChat && onLinkChat) {
          const result = await createAgentProjectForChat(createChat, async (chatID, patch) => { await onLinkChat(chatID, String(patch.agentProject)); }, [], name);
          created = { name: result.name, path: result.name } as AgentProject;
        } else {
          created = await api.agentsCreateProject(name);
        }
        setCreateChat(undefined); setPickingChat(false); setPickQuery('');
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
    if (!list.length || !targetDir || operation?.status === 'running') return;
    const accepted = list.filter((item) => {
      if (item.size <= MAX_UPLOAD_BYTES) return true;
      say(`«${item.name}» больше ${formatSize(MAX_UPLOAD_BYTES)}: положите его через Finder.`, true);
      return false;
    });
    if (!accepted.length) return;
    const totalBytes = accepted.reduce((sum, item) => sum + item.size, 0);
    const startedAt = Date.now();
    const title = accepted.length === 1 ? `Загружаю «${accepted[0].name}»` : `Загружаю файлы (${accepted.length})`;
    const abort = new AbortController();
    uploadAbort.current = abort;
    let sent = 0;
    let done = 0;
    let failed = 0;
    setOperation({ title, status: 'running', detail: 'Готовлю файл…', done: 0, total: totalBytes, startedAt, bytes: true });
    try {
      for (const [index, item] of accepted.entries()) {
        if (abort.signal.aborted) break;
        setOperation({ title, status: 'running', detail: `Файл ${index + 1} из ${accepted.length}`, current: item.name, done: sent, total: totalBytes, startedAt, bytes: true });
        try {
          const data = await toBase64(item);
          await api.agentsUploadWithProgress(targetDir, item.name, data, (loaded, total) => {
            const fraction = total ? loaded / total : 0;
            setOperation((current) => (current && current.status === 'running'
              ? { ...current, done: Math.min(totalBytes, sent + item.size * fraction), detail: fraction >= 1 ? 'Сохраняю на диск…' : `Файл ${index + 1} из ${accepted.length}`, idleSeconds: 0 }
              : current));
          }, abort.signal);
          done += 1;
        } catch (failure) {
          if (failure instanceof DOMException && failure.name === 'AbortError') break;
          failed += 1;
          say(failure instanceof Error ? failure.message : `Не удалось загрузить «${item.name}».`, true);
        }
        sent += item.size;
      }
      const stopped = abort.signal.aborted;
      setOperation({
        title, status: stopped ? 'cancelled' : failed && !done ? 'failed' : 'succeeded', done: totalBytes, total: totalBytes, startedAt, bytes: true,
        elapsedSeconds: (Date.now() - startedAt) / 1000,
        summary: stopped ? `Остановлено. Загружено файлов: ${done}.` : failed ? `Загружено: ${done}, не удалось: ${failed}.` : done === 1 ? 'Файл добавлен.' : `Добавлено файлов: ${done}.`,
      });
    } finally { uploadAbort.current = undefined; }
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
    if (!current || backups.length === 0 || operation?.status === 'running') return;
    const list = [...backups];
    const startedAt = Date.now();
    const title = `Убираю резервные копии в архив (${list.length})`;
    stopRequested.current = false;
    let moved = 0;
    setOperation({ title, status: 'running', detail: 'Готовлю папку архива…', done: 0, total: list.length, startedAt, unit: 'файлов' });
    try {
      if (!current.sections.includes('archive')) await api.agentsCreateFolder(joinPath(current.path, 'archive'));
      for (const entry of list) {
        if (stopRequested.current) break;
        setOperation({ title, status: 'running', detail: 'Переношу в archive/', current: entry.name, done: moved, total: list.length, startedAt, unit: 'файлов', idleSeconds: 0 });
        await api.agentsMove(entry.path, joinPath(current.path, 'archive', entry.name));
        moved += 1;
      }
      setOperation({
        title, status: stopRequested.current ? 'cancelled' : 'succeeded', done: moved, total: list.length, startedAt, elapsedSeconds: (Date.now() - startedAt) / 1000,
        summary: stopRequested.current ? `Остановлено. В архив убрано: ${moved} из ${list.length}.` : `В архив убрано копий: ${moved}.`,
      });
    } catch (failure) {
      setOperation({ title, status: 'failed', done: moved, total: list.length, startedAt, summary: failure instanceof Error ? failure.message : 'Не удалось убрать копии.' });
    }
    await refresh();
  };


  // --- naming a project after a chat ----------------------------------------

  const startNaming = () => { setNaming(true); setChatQuery(''); setPickedChat(undefined); setRefs(undefined); };
  const pickChat = async (chat: Chat) => {
    setPickedChat(chat);
    setRefs(undefined);
    if (project) {
      try { setRefs(await api.agentsReferences(project)); }
      catch (failure) { say(failure instanceof Error ? failure.message : 'Не удалось проверить ссылки.', true); }
    }
  };
  const confirmRename = async () => {
    if (!project || !pickedChat || operation?.status === 'running') return;
    const startedAt = Date.now();
    const title = `Переименовываю «${project.trim()}»`;
    setRenamingProject(true);
    setNaming(false);
    setOperation({ title, status: 'running', detail: `→ ${folderNameFromTitle(pickedChat.title)}`, done: 0, total: 0, startedAt });
    try {
      const result = await api.agentsRenameProject(project, pickedChat.title);
      setOperation({ title, status: 'running', detail: 'Привязываю чат к проекту…', done: 0, total: 0, startedAt });
      await onLinkChat?.(pickedChat.id, result.name);
      setPickedChat(undefined);
      await loadOverview();
      setProject(result.name);
      setDir(result.name);
      closeFile();
      await loadDir(result.name);
      setOperation({
        title: `Папка названа «${result.name}»`, status: 'succeeded', done: 1, total: 1, startedAt, elapsedSeconds: (Date.now() - startedAt) / 1000,
        summary: result.warnings.length ? `Codex и Claude помнят старый путь (${result.warnings.length} запис.): попросят доверие заново.` : 'Чат привязан к проекту.',
      });
    } catch (failure) {
      setOperation({ title, status: 'failed', done: 0, total: 0, startedAt, summary: failure instanceof Error ? failure.message : 'Не удалось переименовать.' });
    } finally { setRenamingProject(false); }
  };


  // --- merging two projects ---------------------------------------------------

  const startMerging = () => {
    setMerging(true); setNaming(false); setMergeQuery(''); setMergeTarget(undefined); setMergePreview(undefined); setMergeMode('merge');
  };
  useEffect(() => {
    if (!merging || !project || !mergeTarget) { setMergePreview(undefined); return undefined; }
    let active = true;
    setMergePreview(undefined);
    api.agentsMergePreview(project, mergeTarget, mergeMode)
      .then((preview) => { if (active) setMergePreview(preview); })
      .catch((failure) => { if (active) say(failure instanceof Error ? failure.message : 'Не удалось посчитать объединение.', true); });
    return () => { active = false; };
  }, [merging, project, mergeTarget, mergeMode, say]);
  const confirmMerge = async () => {
    if (!project || !mergeTarget || operation?.status === 'running') return;
    const from = project;
    const to = mergeTarget;
    const startedAt = Date.now();
    const steps = mergeMode === 'merge' ? ['Подготовка', 'Перенос', 'Завершение'] : ['Подготовка', 'Перенос'];
    const title = `Объединяю «${from.trim()}» → «${to}»`;
    setMergeBusy(true);
    setMerging(false);
    setOperation({ title, status: 'running', detail: 'Запускаю…', done: 0, total: 0, step: 0, steps, startedAt });
    try {
      let job = await api.agentsMerge(from, to, mergeMode);
      jobID.current = job.id;
      let failures = 0;
      for (;;) {
        const stage = job.stage === 'moving' ? 1 : job.stage === 'finishing' ? 2 : 0;
        setOperation({
          title, status: job.status, detail: job.message, current: job.current, done: job.done, total: job.total,
          step: stage, steps, startedAt, idleSeconds: job.idleSeconds, unit: 'файлов',
        });
        if (job.status !== 'running') break;
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        try { job = await api.agentsJob(job.id); failures = 0; }
        catch {
          failures += 1;
          if (failures >= 6) throw new Error('Связь с сервером потеряна. Перенос мог продолжиться: обновите список проектов.');
        }
      }
      jobID.current = undefined;
      if (job.status === 'succeeded' && job.merge) {
        const result = job.merge;
        setOperation({
          title, status: 'succeeded', done: job.total, total: job.total, startedAt, elapsedSeconds: job.elapsedSeconds,
          summary: `Перенесено файлов: ${result.files}${result.duplicates ? ` · одинаковых копий: ${result.duplicates} (в Quarantine)` : ''}${result.renamed ? ` · с пометкой «из …»: ${result.renamed}` : ''}.`,
        });
        setMergeTarget(undefined);
        await loadOverview();
        setProject(result.target);
        setDir(result.target);
        closeFile();
        await loadDir(result.target);
      } else {
        setOperation({ title, status: job.status, done: job.done, total: job.total, startedAt, elapsedSeconds: job.elapsedSeconds, summary: job.error ?? 'Не удалось объединить.' });
        await refresh();
      }
    } catch (failure) {
      jobID.current = undefined;
      setOperation({ title, status: 'failed', done: 0, total: 0, startedAt, summary: failure instanceof Error ? failure.message : 'Не удалось объединить.' });
    } finally { setMergeBusy(false); }
  };

  const cancelOperation = async () => {
    stopRequested.current = true;
    uploadAbort.current?.abort();
    if (jobID.current) {
      setOperation((current) => (current ? { ...current, detail: 'Останавливаю после текущего файла…' } : current));
      try { await api.agentsCancelJob(jobID.current); } catch { /* the poll shows what happened */ }
    }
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

  const allProjects = overview?.projects.filter((entry) => entry.kind === 'project') ?? [];
  const linkedNames = new Set(chats.map((chat) => chat.agentProject).filter(Boolean) as string[]);
  const projects = listFilter === 'all' ? allProjects : allProjects.filter((entry) => linkedNames.has(entry.name) === (listFilter === 'linked'));
  const systems = overview?.projects.filter((entry) => entry.kind === 'system') ?? [];
  const crumbs = useMemo(() => {
    if (!project) return [];
    const parts = dir.split('/').filter(Boolean);
    return parts.map((part, index) => ({ name: part, path: parts.slice(0, index + 1).join('/') }));
  }, [dir, project]);
  const linkedChats = useMemo(() => (project ? chats.filter((chat) => sameName(chat.agentProject, project)) : []), [chats, project]);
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

  // Full path on this Mac, ready to paste into Claude ("fix this file").
  const copyPath = (relative: string, isDirectory: boolean) => {
    const root = (overview?.rootPath ?? '').replace(/\/+$/, '');
    const full = relative ? `${root}/${relative}` : root;
    copyText(full).then(() => say(`Путь скопирован: ${full}`)).catch(() => say('Не удалось скопировать путь.', true));
    return isDirectory;
  };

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
          {!entry.external && <button type="button" title="Скопировать путь" aria-label={`Скопировать путь ${entry.name}`} onClick={() => copyPath(entry.path, entry.isDirectory)}><Copy size={13} /></button>}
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
          <button type="button" className="ag-icon" title="Новый проект" aria-label="Новый проект" onClick={() => { setCreating('project'); setNewName(''); setCreateChat(undefined); setPickingChat(false); }}><Plus size={16} /></button>
          {onLinkChat && <button type="button" className="ag-icon" title="Папки проектов из диалогов" aria-label="Папки проектов из диалогов" onClick={() => setBulkOpen(true)}><ListPlus size={16} /></button>}
        </header>
        <label className="ag-search"><Search size={13} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти файл или папку" aria-label="Поиск" />
          {query && <button type="button" aria-label="Очистить" onClick={() => setQuery('')}><X size={12} /></button>}
        </label>
        {creating === 'project' && (
          <form className="ag-new" onSubmit={(event) => { event.preventDefault(); void submitCreate(); }}>
            <input autoFocus value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Название проекта" aria-label="Название проекта" />
            {onLinkChat && chats.length > 0 && <button type="button" className={pickingChat ? 'is-on' : ''} onClick={() => setPickingChat((value) => !value)} title="Взять название из диалога" aria-label="Из диалога"><MessageSquareText size={13} /></button>}
            <button type="submit" disabled={!newName.trim()}>Создать</button>
            <button type="button" onClick={() => setCreating(undefined)} aria-label="Отмена"><X size={13} /></button>
            {pickingChat && (
              <div className="ag-chatpick" role="listbox" aria-label="Диалоги">
                <input value={pickQuery} onChange={(event) => setPickQuery(event.target.value)} placeholder="Найти диалог…" aria-label="Найти диалог" autoFocus />
                {searchChats(chats.filter((chat) => !chat.isArchived), pickQuery, 7).map((chat) => (
                  <button type="button" role="option" aria-selected={createChat?.id === chat.id} key={chat.id} onClick={() => { setCreateChat(chat); setNewName(agentFolderNameFromChat(chat)); setPickingChat(false); setPickQuery(''); }}>
                    <b>{chat.title}</b><small>{chat.agentProject ? `уже привязан: ${chat.agentProject}` : 'без проекта'}</small>
                  </button>
                ))}
              </div>
            )}
            {createChat && <small className="ag-chatpick-chosen">Диалог: {createChat.title} — привяжу и заполню бриф из CRM.</small>}
            <small>Создам бриф, мост, документы, базу знаний, артефакты и архив.</small>
          </form>
        )}
        <div className="ag-list-scroll">
          {!overview && !loadError && <p className="ag-muted">Загружаю…</p>}
          {loadError && <p className="ag-muted ag-pad" role="alert">{loadError}</p>}
          {chats.length > 0 && allProjects.length > 0 && (
            <div className="ag-filter" role="tablist" aria-label="Фильтр проектов">
              {([['all', `Все ${allProjects.length}`], ['linked', 'С диалогом'], ['unlinked', `Без диалога ${allProjects.filter((entry) => !linkedNames.has(entry.name)).length}`]] as const).map(([id, label]) => (
                <button type="button" role="tab" aria-selected={listFilter === id} key={id} className={listFilter === id ? 'is-on' : ''} onClick={() => setListFilter(id)}>{label}</button>
              ))}
            </div>
          )}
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
                {current?.kind === 'project' && dir === project && (
                  <button type="button" title="Объединить с другой папкой" aria-label="Объединить с другой папкой" aria-pressed={merging} onClick={() => (merging ? setMerging(false) : startMerging())}><Merge size={15} /></button>
                )}
                {current?.kind === 'project' && dir === project && (
                  <button type="button" title="Назвать как чат" aria-label="Назвать папку как чат" aria-pressed={naming} onClick={() => (naming ? setNaming(false) : startNaming())}><Tag size={15} /></button>
                )}
                <button type="button" title="Новый файл" aria-label="Новый файл" onClick={() => { setCreating('file'); setNewName(''); }}><FilePlus size={15} /></button>
                <button type="button" title="Новая папка" aria-label="Новая папка" onClick={() => { setCreating('folder'); setNewName(''); }}><FolderPlus size={15} /></button>
                <button type="button" title="Загрузить файлы" aria-label="Загрузить файлы" onClick={() => uploadRef.current?.click()}><Upload size={15} /></button>
                <button type="button" title="Скопировать путь к папке" aria-label="Скопировать путь к папке" onClick={() => copyPath(dir, true)}><Copy size={15} /></button>
                <button type="button" title="Показать в Finder" aria-label="Показать в Finder" onClick={() => void api.agentsReveal(dir).catch((failure) => say(failure.message, true))}><ExternalLink size={15} /></button>
              </div>
            </header>

            {merging && current && (
              <section className="ag-naming" aria-label="Объединить папки">
                <header><strong>Объединить «{current.name}» с…</strong><button type="button" aria-label="Закрыть" onClick={() => setMerging(false)}><X size={13} /></button></header>
                {!mergeTarget ? (
                  <>
                    <label className="ag-search"><Search size={13} /><input autoFocus value={mergeQuery} onChange={(event) => setMergeQuery(event.target.value)} placeholder="Найти папку" aria-label="Найти папку" /></label>
                    <ul className="ag-chatlist">
                      {rankProjectsForMerge(projects, current.name, mergeQuery).slice(0, 40).map((entry) => (
                        <li key={entry.path}><button type="button" onClick={() => setMergeTarget(entry.name)}><span>{entry.name}</span><em>{entry.childCount} элем.</em></button></li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <div className="ag-confirmcard">
                    <p>Всё из папки:</p>
                    <p className="ag-from">{current.name}</p>
                    <p className="ag-to">→ {mergeTarget}</p>
                    <div className="ag-modes" role="radiogroup" aria-label="Как объединить">
                      <label className={mergeMode === 'merge' ? 'is-active' : ''}><input type="radio" name="merge-mode" checked={mergeMode === 'merge'} onChange={() => setMergeMode('merge')} />
                        <span><strong>Слить содержимое</strong><small>Файлы встанут на свои места; при совпадении имён оба сохранятся</small></span></label>
                      <label className={mergeMode === 'archive' ? 'is-active' : ''}><input type="radio" name="merge-mode" checked={mergeMode === 'archive'} onChange={() => setMergeMode('archive')} />
                        <span><strong>Положить в архив</strong><small>Вся папка целиком в «{mergeTarget}/archive»: удобно для старых версий</small></span></label>
                    </div>
                    {!mergePreview && <small className="ag-muted">Считаю, что переедет…</small>}
                    {mergePreview && (
                      <div className="ag-refwarn" style={{ color: 'inherit' }}>
                        Переедет файлов: {mergePreview.files} ({formatSize(mergePreview.bytes)}).
                        {mergePreview.duplicates > 0 && <> Одинаковых копий: {mergePreview.duplicates}, они уйдут в Quarantine.</>}
                        {mergePreview.renamed > 0 && <> Совпали по имени, но разные: {mergePreview.renamed}, получат пометку «(из {current.name.trim().slice(0, 24)})».</>}
                      </div>
                    )}
                    {mergePreview && mergePreview.blocking.length > 0 && (
                      <div className="ag-refbad" role="alert">
                        <strong>Нельзя: на папку ссылаются, подключение сломается.</strong>
                        {mergePreview.blocking.slice(0, 3).map((ref) => <code key={`${ref.file}:${ref.line}`}>{ref.file}:{ref.line}</code>)}
                      </div>
                    )}
                    <div className="ag-confirmrow">
                      <button type="button" className="ag-primary" disabled={!mergePreview || mergePreview.blocking.length > 0 || mergeBusy} onClick={() => void confirmMerge()}>{mergeBusy ? 'Объединяю…' : 'Объединить'}</button>
                      <button type="button" onClick={() => setMergeTarget(undefined)}>Другая папка</button>
                    </div>
                    <small className="ag-muted">Ничего не удаляется: пустая исходная папка и копии лежат в Quarantine, есть журнал переноса.</small>
                  </div>
                )}
              </section>
            )}

            {naming && current && (
              <section className="ag-naming" aria-label="Назвать папку как чат">
                <header><strong>Назвать «{current.name}» как чат</strong><button type="button" aria-label="Закрыть" onClick={() => setNaming(false)}><X size={13} /></button></header>
                {!pickedChat ? (
                  <>
                    <label className="ag-search"><Search size={13} /><input autoFocus value={chatQuery} onChange={(event) => setChatQuery(event.target.value)} placeholder="Найти чат" aria-label="Найти чат" /></label>
                    <ul className="ag-chatlist">
                      {rankChatsForProject(chats, current.name, chatQuery).slice(0, 40).map((chat) => (
                        <li key={chat.id}>
                          <button type="button" onClick={() => void pickChat(chat)}>
                            <span>{chat.title}</span>
                            {sameName(chat.agentProject, current.name) && <em>привязан</em>}
                          </button>
                        </li>
                      ))}
                      {chats.length === 0 && <li className="ag-muted">Чатов нет.</li>}
                    </ul>
                  </>
                ) : (
                  <div className="ag-confirmcard">
                    <p>Переименовать папку:</p>
                    <p className="ag-from">{current.name}</p>
                    <p className="ag-to">→ {folderNameFromTitle(pickedChat.title) || '—'}</p>
                    {!refs && <small className="ag-muted">Проверяю, что ссылается на папку…</small>}
                    {refs && refs.blocking.length > 0 && (
                      <div className="ag-refbad" role="alert">
                        <strong>Нельзя: на папку ссылаются, подключение сломается.</strong>
                        {refs.blocking.slice(0, 3).map((ref) => <code key={`${ref.file}:${ref.line}`}>{ref.file}:{ref.line}</code>)}
                      </div>
                    )}
                    {refs && refs.blocking.length === 0 && refs.warnings.length > 0 && (
                      <div className="ag-refwarn">
                        Codex и Claude помнят этот путь ({refs.warnings.length} запис.): после переименования они попросят доверие заново.
                      </div>
                    )}
                    {refs && refs.notes.length > 0 && <small className="ag-muted">В реестре MCP упоминается старое имя ({refs.notes.length}): текст останется прежним.</small>}
                    <div className="ag-confirmrow">
                      <button type="button" className="ag-primary" disabled={!refs || refs.blocking.length > 0 || renaming_ || !folderNameFromTitle(pickedChat.title)} onClick={() => void confirmRename()}>
                        {renaming_ ? 'Переименовываю…' : 'Переименовать'}
                      </button>
                      <button type="button" onClick={() => { setPickedChat(undefined); setRefs(undefined); }}>Другой чат</button>
                    </div>
                    <small className="ag-muted">Чат привяжется к проекту сам.</small>
                  </div>
                )}
              </section>
            )}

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
                <button type="button" title="Скопировать путь к файлу" aria-label="Скопировать путь к файлу" onClick={() => copyPath(file.path, false)}><Copy size={15} /></button>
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

      {operation && <OperationCard operation={operation} onCancel={operation.status === 'running' ? () => void cancelOperation() : undefined} onClose={() => setOperation(undefined)} />}

      {(notice || error) && <div className={`ag-toast ${error ? 'bad' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}</div>}
      {bulkOpen && onLinkChat && (
        <BulkProjectsDialog
          chats={chats}
          existingNames={allProjects.map((entry) => entry.name)}
          onLink={onLinkChat}
          onClose={() => setBulkOpen(false)}
          onDone={() => { void loadOverview(); }}
        />
      )}
    </main>
  );
}
