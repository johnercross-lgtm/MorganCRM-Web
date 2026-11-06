'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArchiveX,
  Check,
  CheckCircle2,
  ChevronDown,
  CloudUpload,
  Eye,
  EyeOff,
  FileText,
  LoaderCircle,
  MessageCircle,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';

import { api } from '@/lib/api';
import { normalizeProjectName, parseProjectAccessPaste, type ParsedProjectAccessRow, type ProjectAccessPasteResult } from '@/lib/projectAccessImportParser';
import type { Chat, CRMFolder, CRMCatalog } from '@/lib/types';

type ImportRow = ParsedProjectAccessRow & {
  rowKey: string;
  projectID: string;
  chatID: string;
  mine: boolean;
};

type ImportFilter = 'all' | 'mine' | 'other' | 'unassigned';
type DuplicatePair = { row: ImportRow; duplicateOf: ImportRow; passwordsDiffer: boolean };
type ImportSource = { key: string; label: string; count: number };

export function ProjectAccessImport() {
  const [catalog, setCatalog] = useState<CRMCatalog>();
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [chatError, setChatError] = useState('');
  const [source, setSource] = useState('');
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ProjectAccessPasteResult>();
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [savedRowKeys, setSavedRowKeys] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [savingRowKey, setSavingRowKey] = useState<string>();
  const [message, setMessage] = useState('');
  const [issues, setIssues] = useState<Array<{ rowNumber: number; reason: string; sourceRow?: number; sourceSheet?: string }>>([]);
  const [filter, setFilter] = useState<ImportFilter>('all');
  const [selectedSources, setSelectedSources] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState('');
  const [openPickerRow, setOpenPickerRow] = useState<string>();
  const [revealedPasswords, setRevealedPasswords] = useState<Set<string>>(() => new Set());
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void api.catalog().then((result) => {
      if (active) setCatalog(result);
    }).catch((reason) => {
      if (active) setCatalogError(reason instanceof Error ? reason.message : 'Не удалось загрузить папки Morgan CRM.');
    });
    void api.chats('all').then((result) => {
      if (active) {
        setChats(result);
        setChatsLoaded(true);
      }
    }).catch((reason) => {
      if (active) setChatError(reason instanceof Error ? reason.message : 'Не удалось загрузить диалоги Morgan CRM.');
    });
    return () => { active = false; };
  }, []);

  const chatByID = useMemo(() => new Map(chats.map((chat) => [chat.id, chat])), [chats]);
  const folderByID = useMemo(() => new Map((catalog?.folders ?? []).map((folder) => [folder.id, folder])), [catalog]);
  const includedRows = useMemo(() => rows.filter((row) => row.mine), [rows]);
  const pendingRows = useMemo(() => includedRows.filter((row) => !savedRowKeys.has(row.rowKey)), [includedRows, savedRowKeys]);
  const excludedCount = rows.length - includedRows.length;
  const unassignedRows = pendingRows.filter((row) => !row.chatID);
  const duplicateAnalysis = useMemo(() => analyzeDuplicateRows(includedRows), [includedRows]);
  const pendingDuplicateAnalysis = useMemo(() => analyzeDuplicateRows(pendingRows), [pendingRows]);
  const duplicateKeys = duplicateAnalysis.duplicateKeys;
  const importSources = useMemo<ImportSource[]>(() => {
    const counts = new Map<string, ImportSource>();
    rows.forEach((row) => {
      const label = integratorSourceLabel(row.integrator);
      const key = normalizeProjectName(label);
      const existing = counts.get(key);
      counts.set(key, { key, label, count: (existing?.count ?? 0) + 1 });
    });
    return [...counts.values()].sort((left, right) => left.label.localeCompare(right.label, 'ru'));
  }, [rows]);
  const selectedSourceCount = pendingRows.filter((row) => selectedSources.has(normalizeProjectName(integratorSourceLabel(row.integrator)))).length;
  const filteredRows = useMemo(() => {
    const query = normalizeProjectName(search);
    return rows.filter((row) => {
      if (filter === 'mine' && !row.mine) return false;
      if (filter === 'other' && row.mine) return false;
      if (filter === 'unassigned' && (!row.mine || !row.chatID)) return false;
      if (selectedSources.size > 0 && !selectedSources.has(normalizeProjectName(integratorSourceLabel(row.integrator)))) return false;
      if (!query) return true;
      const chatTitle = chatByID.get(row.chatID)?.title ?? '';
      const folderTitle = folderByID.get(row.projectID)?.title ?? '';
      return [row.projectName, row.title, row.integrator, row.login, row.sourceSheet, chatTitle, folderTitle]
        .some((value) => normalizeProjectName(value ?? '').includes(query));
    });
  }, [chatByID, filter, folderByID, rows, search, selectedSources]);
  const visibleMineCount = filteredRows.filter((row) => row.mine && !savedRowKeys.has(row.rowKey)).length;

  const canSave = !!parsed
    && pendingRows.length > 0
    && !busy
    && unassignedRows.length === 0
    && duplicateAnalysis.conflictingRows.size === 0
    && parsed.skippedRows === 0
    && pendingRows.length <= 1_000
    && !catalogError
    && !chatError;

  const replaceSource = (nextSource: string, nextFileName = '') => {
    setSource(nextSource);
    setFileName(nextFileName);
    setParsed(undefined);
    setRows([]);
    setSavedRowKeys(new Set());
    setIssues([]);
    setMessage('');
    setSearch('');
    setFilter('all');
    setSelectedSources(new Set());
  };

  const parseInput = () => {
    setMessage('');
    setIssues([]);
    setRows([]);
    setSavedRowKeys(new Set());
    setParsed(undefined);
    if (!source.trim()) {
      setMessage('Вставьте данные или выберите файл с таблицей.');
      return;
    }
    if (source.length > 1_000_000) {
      setMessage('Файл слишком большой. Разделите данные на части до 1000 строк.');
      return;
    }

    const result = parseProjectAccessPaste(source);
    const folders = catalog?.folders ?? [];
    const mappedRows = result.rows.map((row, index) => {
      const matchingChats = exactChatMatches(row.projectName, chats);
      const chat = matchingChats.length === 1 ? matchingChats[0] : undefined;
      const projectMatches = exactProjectMatches(row.projectName, folders);
      const companyMatches = row.title ? exactProjectMatches(row.title, folders) : [];
      const projectID = chat?.projectID
        ?? (projectMatches.length === 1 ? projectMatches[0].id : companyMatches.length === 1 ? companyMatches[0].id : '');
      return {
        ...row,
        rowKey: `${row.sourceSheet ?? 'paste'}-${row.sourceRow}-${index}`,
        projectID,
        chatID: chat?.id ?? '',
        mine: true,
      };
    });
    setParsed(result);
    setRows(mappedRows);
    setFilter('all');
    setSelectedSources(new Set());
    if (result.rows.length === 0) {
      setMessage('Не удалось найти доступы. Проверьте столбцы проекта или диалога, логина и пароля.');
    } else if (result.skippedRows > 0) {
      setMessage(`Распознано ${result.rows.length} строк. Ещё ${result.skippedRows} строк не содержат проекта или логина.`);
    }
  };

  const updateRow = (rowKey: string, transform: (row: ImportRow) => ImportRow) => {
    setRows((current) => current.map((row) => row.rowKey === rowKey ? transform(row) : row));
  };

  const assignChat = (rowKey: string, chat?: Chat) => {
    updateRow(rowKey, (row) => ({
      ...row,
      chatID: chat?.id ?? '',
      projectID: chat?.projectID ?? row.projectID,
    }));
  };

  const applySelectedSources = () => {
    if (selectedSources.size === 0 || busy) return;
    setRows((current) => current.map((row) => ({
      ...row,
      mine: savedRowKeys.has(row.rowKey) ? row.mine : selectedSources.has(normalizeProjectName(integratorSourceLabel(row.integrator))),
    })));
    setFilter('mine');
    setSearch('');
  };

  const canSaveRow = (row: ImportRow) => !!parsed
    && row.mine
    && !savedRowKeys.has(row.rowKey)
    && !duplicateAnalysis.conflictingRows.has(row.rowKey)
    && !!row.chatID
    && !busy
    && !catalogError
    && !chatError;

  const persistRows = async (selectedRows: ImportRow[], bulk: boolean, collapsedDuplicates = 0) => {
    if (!parsed || selectedRows.length === 0 || busy) return;
    setBusy(true);
    setSavingRowKey(bulk ? undefined : selectedRows[0].rowKey);
    setMessage(bulk ? 'Сохраняю доступы в папки и карточки диалогов…' : 'Сохраняю доступ в карточку диалога…');
    setIssues([]);
    const importRows = selectedRows;
    const folderRows = importRows.filter((row) => row.projectID);
    const chatOnlyRows = importRows.filter((row) => !row.projectID);
    const batch = folderRows.map((row) => ({
      projectID: row.projectID,
      chatID: row.chatID,
      chatTitle: row.projectName,
      title: row.title,
      login: row.login,
      password: row.password,
    }));
    try {
      const totals = { created: 0, updated: 0, unchanged: 0 };
      const rowIssues: typeof issues = [];
      const successfulRowKeys = new Set<string>();

      if (batch.length > 0) {
        const result = await api.importProjectAccesses({ rows: batch });
        totals.created += result.created;
        totals.updated += result.updated;
        totals.unchanged += result.unchanged;
        result.issues.forEach((issue) => {
          const source = folderRows[issue.rowNumber - 1];
          rowIssues.push({
            ...issue,
            rowNumber: source ? rows.findIndex((row) => row.rowKey === source.rowKey) + 1 : issue.rowNumber,
            sourceRow: source?.sourceRow,
            sourceSheet: source?.sourceSheet,
          });
        });
        const failedFolderIndexes = new Set(result.issues.map((issue) => issue.rowNumber - 1));
        folderRows.forEach((row, index) => {
          if (!failedFolderIndexes.has(index)) successfulRowKeys.add(row.rowKey);
        });
      }

      const existingByChat = new Map<string, Awaited<ReturnType<typeof api.clientAccesses>>>();
      for (const row of chatOnlyRows) {
        const chat = chatByID.get(row.chatID);
        if (!chat) {
          rowIssues.push({ rowNumber: rows.findIndex((entry) => entry.rowKey === row.rowKey) + 1, reason: 'Диалог не найден. Выберите его повторно.', sourceRow: row.sourceRow, sourceSheet: row.sourceSheet });
          continue;
        }

        try {
          let chatAccesses = existingByChat.get(chat.id);
          if (!chatAccesses) {
            chatAccesses = await api.clientAccesses(chat.id);
            existingByChat.set(chat.id, chatAccesses);
          }
          const title = row.projectName.trim();
          const login = row.login.trim();
          const matches = chatAccesses.filter((access) =>
            normalizeProjectName(access.title) === normalizeProjectName(title)
            && normalizeProjectName(access.login) === normalizeProjectName(login),
          );
          if (matches.length > 1) {
            rowIssues.push({ rowNumber: rows.findIndex((entry) => entry.rowKey === row.rowKey) + 1, reason: 'В карточке диалога уже есть несколько одинаковых доступов. Удалите дубликаты и повторите импорт.', sourceRow: row.sourceRow, sourceSheet: row.sourceSheet });
            continue;
          }

          const existing = matches[0];
          const input = {
            title,
            login,
            ...(row.password ? { password: row.password } : {}),
            url: existing?.url ?? '',
            note: existing?.note ?? '',
          };
          if (existing) {
            await api.updateClientAccess(existing.id, input);
            totals.updated += 1;
          } else {
            const created = await api.createClientAccess(chat.id, input);
            existingByChat.set(chat.id, [...chatAccesses, created]);
            totals.created += 1;
          }
          successfulRowKeys.add(row.rowKey);
        } catch (reason) {
          rowIssues.push({
            rowNumber: rows.findIndex((entry) => entry.rowKey === row.rowKey) + 1,
            reason: reason instanceof Error ? reason.message : 'Не удалось сохранить доступ в карточке диалога.',
            sourceRow: row.sourceRow,
            sourceSheet: row.sourceSheet,
          });
        }
      }

      if (successfulRowKeys.size > 0) {
        setSavedRowKeys((current) => new Set([...current, ...successfulRowKeys]));
      }

      if (rowIssues.length > 0) {
        setIssues(rowIssues);
        setMessage(`Сохранено: ${totals.created + totals.updated + totals.unchanged}. Не сохранено: ${rowIssues.length}. Проверьте отмеченные строки.`);
      } else {
        const excludedNote = excludedCount > 0 ? ` Исключено как «Не моё»: ${excludedCount}.` : '';
        const duplicateNote = collapsedDuplicates > 0 ? ` Повторных копий объединено: ${collapsedDuplicates}.` : '';
        setMessage(`Готово. Добавлено: ${totals.created}; обновлено: ${totals.updated}; без изменений: ${totals.unchanged}.${excludedNote}${duplicateNote}`);
        if (bulk) {
          setSource('');
          setFileName('');
          setParsed(undefined);
          setRows([]);
          setSavedRowKeys(new Set());
        }
      }
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'Не удалось сохранить доступы.');
    } finally {
      setBusy(false);
      setSavingRowKey(undefined);
    }
  };

  const saveRows = async () => {
    if (!canSave) return;
    await persistRows(pendingDuplicateAnalysis.uniqueRows, true, pendingRows.length - pendingDuplicateAnalysis.uniqueRows.length);
  };

  const saveRow = async (row: ImportRow) => {
    if (!canSaveRow(row)) return;
    await persistRows([row], false);
  };

  const togglePassword = (rowKey: string) => {
    setRevealedPasswords((current) => {
      const next = new Set(current);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  const loadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      replaceSource(await file.text(), file.name);
    } catch {
      setMessage('Не удалось прочитать файл. Попробуйте вставить его содержимое вручную.');
    }
  };

  return <section className="project-access-import-screen" aria-labelledby="project-import-title">
    <header className="project-import-hero">
      <div>
        <span className="project-import-eyebrow">РАБОТА С ДОСТУПАМИ</span>
        <h2 id="project-import-title">Импорт доступов</h2>
        <p>Распределите логины и пароли по папкам и диалогам. Данные сохраняются локально, пароли — в Keychain этого Mac.</p>
      </div>
      <div className="project-import-steps" aria-label="Этапы импорта">
        <span className="is-current"><b>1</b> Данные</span><i />
        <span className={parsed ? 'is-current' : ''}><b>2</b> Сопоставление</span><i />
        <span><b>3</b> Сохранение</span>
      </div>
    </header>

    <div className="project-import-source-grid">
      <div className={`project-import-source-card ${parsed ? 'is-parsed' : ''}`}>
        <div className="project-import-source-title"><FileText size={17} /><div><strong>Добавьте таблицу</strong><span>Вставьте текст, CSV или JSON из Google Sheets</span></div></div>
        <label className="project-import-label" htmlFor="project-access-paste">Содержимое таблицы</label>
        <textarea
          id="project-access-paste"
          className="project-import-textarea"
          value={source}
          onChange={(event) => replaceSource(event.target.value)}
          placeholder={'Проект\tЛогин\tПароль\nНазвание диалога\tlogin@example.com\t••••••••'}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          rows={7}
          aria-describedby="project-import-hint"
        />
        <div className="project-import-source-actions">
          <div className="project-import-file-control">
            <input ref={fileInput} type="file" accept=".json,.csv,.tsv,.txt,text/plain,application/json,text/csv" onChange={(event) => void loadFile(event)} aria-label="Выбрать файл для импорта" />
            <button type="button" className="settings-secondary" onClick={() => fileInput.current?.click()}><FileText size={14} />{fileName || 'Выбрать файл'}</button>
            {fileName && <button type="button" className="project-import-clear-file" onClick={() => replaceSource('')} aria-label="Убрать выбранный файл"><X size={13} /></button>}
          </div>
          <div className="project-import-actions">
            <button type="button" className="settings-secondary" onClick={() => replaceSource('')} disabled={!source}>Очистить</button>
            <button type="button" className="settings-primary" onClick={parseInput} disabled={!source.trim() || !catalog || !chatsLoaded || busy}><CloudUpload size={14} />Разобрать данные</button>
          </div>
        </div>
        <p className="project-import-guidance" id="project-import-hint">Понимает заголовки «Название чата», «Компания», «Логин», «Пароль»; объединённые названия проектов переносятся на следующие строки.</p>
      </div>

      <aside className="project-import-side-card">
        <div className="project-import-side-icon"><ShieldCheck size={18} /></div>
        <strong>Перед сохранением</strong>
        <ul>
          <li>Проверьте, что выбран нужный диалог и папка.</li>
          <li>Нажмите «Не моё» у чужих доступов — они не попадут в импорт.</li>
          <li>Пароли скрыты в списке и сохраняются в Keychain.</li>
        </ul>
        <div className="project-import-source-status">
          <span className={catalog ? 'is-ready' : ''}><CheckCircle2 size={14} />{catalog ? `${catalog.folders.length} папок загружено` : 'Загружаю папки…'}</span>
          <span className={chatsLoaded ? 'is-ready' : ''}><MessageCircle size={14} />{chatsLoaded ? `${chats.length} диалогов для поиска` : chatError ? 'Не удалось загрузить диалоги' : 'Загружаю диалоги…'}</span>
        </div>
      </aside>
    </div>

    {(catalogError || chatError) && <div className="project-import-error" role="alert"><AlertCircle size={15} />{catalogError || chatError}</div>}
    {message && <p className={message.startsWith('Готово.') ? 'project-import-success' : 'project-import-message'} role="status">{message}</p>}

    {parsed && rows.length > 0 && <div className="project-import-review">
      <div className="project-import-stats" aria-label="Сводка импорта">
        <StatCard icon={<FileText size={16} />} label="Распознано" value={rows.length} />
        <StatCard icon={<CheckCircle2 size={16} />} label="Осталось сохранить" value={pendingRows.length} tone="success" />
        <StatCard icon={<CheckCircle2 size={16} />} label="Уже сохранено" value={savedRowKeys.size} tone="success" />
        <StatCard icon={<Search size={16} />} label="Нужно назначить" value={unassignedRows.length} tone={unassignedRows.length ? 'warning' : 'success'} />
      </div>

      <div className="project-import-review-heading">
        <div><h3>Проверьте и распределите строки</h3><p>{parsed.format} · Пароли не отображаются, пока вы их не откроете.</p></div>
        <div className="project-import-review-tools">
          <label className="project-import-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Поиск по проекту, логину, интегратору…" aria-label="Поиск по строкам импорта" />{search && <button type="button" onClick={() => setSearch('')} aria-label="Очистить поиск"><X size={13} /></button>}</label>
          <button type="button" className="settings-secondary project-import-bulk-exclude" disabled={!search.trim() || visibleMineCount === 0 || busy} onClick={() => {
            const visibleKeys = new Set(filteredRows.map((row) => row.rowKey));
            setRows((current) => current.map((row) => visibleKeys.has(row.rowKey) ? { ...row, mine: false } : row));
          }}><ArchiveX size={13} />Не моё найденное{visibleMineCount > 0 ? ` · ${visibleMineCount}` : ''}</button>
        </div>
      </div>

      <section className="project-import-source-filter" aria-label="Фильтр по интегратору">
        <div className="project-import-source-filter-heading">
          <div><strong>Источники</strong><span>Отметьте одного или нескольких интеграторов, затем оставьте их строки к импорту.</span></div>
          <div className="project-import-source-filter-actions">
            {selectedSources.size > 0 && <button type="button" className="settings-secondary" onClick={() => setSelectedSources(new Set())}>Все источники</button>}
            <button type="button" className="settings-primary" onClick={applySelectedSources} disabled={selectedSources.size === 0 || selectedSourceCount === 0 || busy}>
              Оставить выбранных к импорту{selectedSourceCount > 0 ? ` · ${selectedSourceCount}` : ''}
            </button>
          </div>
        </div>
        <div className="project-import-source-chips" role="group" aria-label="Выбрать источники импорта">
          {importSources.map((source) => {
            const selected = selectedSources.has(source.key);
            return <button
              type="button"
              key={source.key}
              className={selected ? 'is-selected' : ''}
              aria-pressed={selected}
              onClick={() => setSelectedSources((current) => {
                const next = new Set(current);
                if (next.has(source.key)) next.delete(source.key);
                else next.add(source.key);
                return next;
              })}
            >{source.label}<span>{source.count}</span></button>;
          })}
        </div>
      </section>

      <div className="project-import-filterbar" role="tablist" aria-label="Фильтр строк импорта">
        <FilterButton active={filter === 'all'} count={rows.length} onClick={() => setFilter('all')}>Все</FilterButton>
        <FilterButton active={filter === 'mine'} count={pendingRows.length} onClick={() => setFilter('mine')}>К импорту</FilterButton>
        <FilterButton active={filter === 'other'} count={excludedCount} onClick={() => setFilter('other')}>Не моё</FilterButton>
        <FilterButton active={filter === 'unassigned'} count={unassignedRows.length} onClick={() => setFilter('unassigned')}>Нужно назначить</FilterButton>
      </div>

      {parsed.skippedRows > 0 && <div className="project-import-warning"><AlertCircle size={15} />Не удалось связать {parsed.skippedRows} строк с проектом или логином. Исправьте источник до сохранения.</div>}
      {duplicateKeys.size > 0 && duplicateAnalysis.conflictingRows.size === 0 && <div className="project-import-info"><CheckCircle2 size={15} />Найдены одинаковые строки ({duplicateKeys.size}). При сохранении повторные копии будут объединены.</div>}
      {duplicateAnalysis.conflictingRows.size > 0 && <div className="project-import-warning"><AlertCircle size={15} /><span>Одинаковый доступ указан с разными паролями. Оставьте нужную строку, а у второй нажмите «Не моё». {duplicateAnalysis.pairs.filter((pair) => pair.passwordsDiffer).slice(0, 3).map((pair) => `${pair.duplicateOf.projectName} · строки ${pair.duplicateOf.sourceRow} и ${pair.row.sourceRow}`).join('; ')}</span></div>}
      {pendingRows.length > 1_000 && <div className="project-import-warning"><AlertCircle size={15} />За один раз можно сохранить не более 1000 строк.</div>}

      <div className="project-import-table-wrap">
        <table className="project-import-table project-import-table-full">
          <thead><tr><th>Проект и источник</th><th>Папка</th><th>Диалог Morgan CRM</th><th>Логин</th><th>Пароль</th><th>Участие</th><th>Действие</th></tr></thead>
          <tbody>{filteredRows.map((row) => {
            const chat = chatByID.get(row.chatID);
            const folder = folderByID.get(row.projectID);
            const isDuplicate = duplicateKeys.has(row.rowKey);
            const duplicatePair = duplicateAnalysis.pairs.find((pair) => pair.row.rowKey === row.rowKey);
            const passwordIsRevealed = revealedPasswords.has(row.rowKey);
            const isSaved = savedRowKeys.has(row.rowKey);
            return <tr key={row.rowKey} className={`${row.mine ? '' : 'is-excluded'} ${isDuplicate ? 'is-duplicate' : ''}`}>
              <td className="project-import-source-cell">
                <strong>{row.projectName}</strong>
                <div className="project-import-row-meta">
                  {row.sourceSheet && <span>{row.sourceSheet} · строка {row.sourceRow}</span>}
                  {row.title && <span className="project-import-company" title={row.title}>{row.title}</span>}
                  {row.integrator && <span className="project-import-integrator"><Users size={11} />{row.integrator}</span>}
                  {duplicatePair && <span className="project-import-duplicate-note">Повтор строки {duplicatePair.duplicateOf.sourceRow}{duplicatePair.passwordsDiffer ? ' · пароль отличается' : ''}</span>}
                </div>
              </td>
              <td>
                <label className="project-import-select-wrap">
                  <span className="visually-hidden">Папка Morgan CRM для {row.projectName}</span>
                  <select value={row.projectID} disabled={!row.mine || isSaved || busy} onChange={(event) => updateRow(row.rowKey, (current) => ({ ...current, projectID: event.target.value }))}>
                    <option value="">Выберите папку…</option>
                    {(catalog?.folders ?? []).map((project) => {
                      const parentTitle = project.parentID ? folderByID.get(project.parentID)?.title : undefined;
                      return <option key={project.id} value={project.id}>{parentTitle ? `${parentTitle} / ${project.title}` : project.title}</option>;
                    })}
                  </select><ChevronDown size={12} aria-hidden="true" />
                </label>
                {folder && <small className="project-import-folder-hint">{folder.parentID ? 'Вложенная папка' : 'Папка проекта'}</small>}
              </td>
              <td>
                <DialogSearchPicker
                  rowKey={row.rowKey}
                  chats={chats}
                  selected={chat}
                  open={openPickerRow === row.rowKey}
                  disabled={!row.mine || isSaved || busy}
                  onOpen={setOpenPickerRow}
                  onSelect={(nextChat) => assignChat(row.rowKey, nextChat)}
                />
                {!row.chatID && row.mine && <small className="project-import-folder-hint">Найти совпадение по названию проекта</small>}
              </td>
              <td><code className="project-import-login" title={row.login}>{row.login}</code></td>
              <td>
                {row.password ? <button type="button" className="project-import-password-toggle" onClick={() => togglePassword(row.rowKey)} aria-label={passwordIsRevealed ? `Скрыть пароль, строка ${row.sourceRow}` : `Показать пароль, строка ${row.sourceRow}`}>
                  {passwordIsRevealed ? <><EyeOff size={13} /><code>{row.password}</code></> : <><Eye size={13} /><span>••••••••</span></>}
                </button> : <span className="project-import-password-empty">не задан</span>}
              </td>
              <td>
                <button type="button" className={`project-import-owner-button ${row.mine ? '' : 'is-not-mine'}`} aria-pressed={!row.mine} disabled={busy || isSaved} onClick={() => updateRow(row.rowKey, (current) => ({ ...current, mine: !current.mine }))}>
                  {row.mine ? <><Check size={13} />Не моё</> : <><RotateCcw size={13} />Вернуть</>}
                </button>
              </td>
              <td>
                <button
                  type="button"
                  className={`project-import-row-save${isSaved ? ' is-saved' : ''}`}
                  onClick={() => void saveRow(row)}
                  disabled={isSaved || !canSaveRow(row)}
                  title={isSaved ? 'Этот доступ уже сохранён' : !row.mine ? 'Верните строку к импорту, чтобы сохранить' : duplicateAnalysis.conflictingRows.has(row.rowKey) ? 'Оставьте нужный вариант, а у второго нажмите «Не моё»' : !row.chatID ? 'Сначала выберите диалог' : 'Сохранить только эту строку'}
                  aria-label={isSaved ? `Доступ строки ${row.sourceRow} сохранён` : `Сохранить доступ строки ${row.sourceRow}`}
                >
                  {isSaved ? <CheckCircle2 size={13} /> : savingRowKey === row.rowKey ? <LoaderCircle className="project-import-spinner" size={13} /> : <Save size={13} />}
                  {isSaved ? 'Готово' : 'Сохранить'}
                </button>
              </td>
            </tr>;
          })}</tbody>
        </table>
        {filteredRows.length === 0 && <div className="project-import-empty"><Search size={17} /><strong>Ничего не найдено</strong><span>Измените поисковый запрос или выберите другой фильтр.</span></div>}
      </div>

      <div className="project-import-bottom-bar">
        <div><strong>{pendingRows.length} строк осталось сохранить{savedRowKeys.size > 0 ? ` · ${savedRowKeys.size} уже сохранено` : ''}</strong><span>Можно сохранить строку отдельно или обработать все оставшиеся разом. «Не моё» исключается.</span></div>
        <button type="button" className="settings-primary project-import-save" onClick={() => void saveRows()} disabled={!canSave}>
          {busy ? <LoaderCircle className="project-import-spinner" size={15} /> : <CloudUpload size={15} />}
          {busy ? 'Сохраняю…' : `Сохранить ${pendingRows.length} доступов`}
        </button>
      </div>
    </div>}
  </section>;
}

function StatCard({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone?: 'success' | 'muted' | 'warning' }) {
  return <div className={`project-import-stat ${tone ? `is-${tone}` : ''}`}><span>{icon}</span><div><strong>{value}</strong><small>{label}</small></div></div>;
}

function FilterButton({ active, count, onClick, children }: { active: boolean; count: number; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" role="tab" aria-selected={active} className={active ? 'is-active' : ''} onClick={onClick}>{children}<span>{count}</span></button>;
}

function DialogSearchPicker({
  rowKey,
  chats,
  selected,
  open,
  disabled,
  onOpen,
  onSelect,
}: {
  rowKey: string;
  chats: Chat[];
  selected?: Chat;
  open: boolean;
  disabled: boolean;
  onOpen: (rowKey?: string) => void;
  onSelect: (chat?: Chat) => void;
}) {
  const [query, setQuery] = useState(selected?.title ?? '');
  const [activeIndex, setActiveIndex] = useState(0);
  const optionsID = `dialog-search-${rowKey.replace(/[^a-z\d_-]/gi, '-')}`;

  useEffect(() => {
    if (!open) setQuery(selected?.title ?? '');
  }, [open, selected?.id, selected?.title]);

  const results = useMemo(() => searchChats(chats, query).slice(0, 7), [chats, query]);

  const choose = (chat: Chat) => {
    setQuery(chat.title);
    setActiveIndex(0);
    onSelect(chat);
    onOpen(undefined);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && results.length > 0) {
      event.preventDefault();
      setActiveIndex((current) => Math.min(current + 1, results.length - 1));
    } else if (event.key === 'ArrowUp' && results.length > 0) {
      event.preventDefault();
      setActiveIndex((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter' && results[activeIndex]) {
      event.preventDefault();
      choose(results[activeIndex]);
    } else if (event.key === 'Escape') {
      setQuery(selected?.title ?? '');
      onOpen(undefined);
    }
  };

  return <div className="project-import-dialog-picker">
    <div className={`project-import-dialog-search ${selected ? 'has-selection' : ''}`}>
      <Search size={14} aria-hidden="true" />
      <input
        role="combobox"
        aria-label="Найти диалог Morgan CRM"
        aria-expanded={open}
        aria-controls={optionsID}
        aria-activedescendant={open && results[activeIndex] ? `${optionsID}-option-${activeIndex}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        value={query}
        disabled={disabled}
        placeholder="Найти диалог…"
        onFocus={() => onOpen(rowKey)}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
          onSelect(undefined);
          onOpen(rowKey);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => window.setTimeout(() => onOpen(undefined), 100)}
      />
      {selected ? <span className="project-import-dialog-check" title="Диалог выбран"><CheckCircle2 size={14} /></span> : <ChevronDown size={13} aria-hidden="true" />}
    </div>
    {open && !disabled && <div className="project-import-dialog-results" id={optionsID} role="listbox" aria-label="Результаты поиска диалогов">
      {results.length > 0 ? results.map((chat, index) => <button
        type="button"
        role="option"
        id={`${optionsID}-option-${index}`}
        aria-selected={index === activeIndex}
        key={chat.id}
        onMouseDown={(event) => event.preventDefault()}
        onMouseEnter={() => setActiveIndex(index)}
        onClick={() => choose(chat)}
      >
        <span className="project-import-chat-avatar">{chat.title.trim().charAt(0).toLocaleUpperCase() || <MessageCircle size={13} />}</span>
        <span className="project-import-chat-result-copy"><strong>{chat.title}</strong><small>{chat.projectTitle || (chat.username ? `@${chat.username}` : chat.kind)}</small></span>
        {chat.id === selected?.id && <Check size={14} />}
      </button>) : <div className="project-import-no-dialogs"><strong>Диалог не найден</strong><span>Попробуйте часть названия, username или название папки.</span></div>}
      {results.length === 7 && <span className="project-import-results-hint">Уточните поиск, чтобы увидеть другие диалоги.</span>}
    </div>}
  </div>;
}

function searchChats(chats: Chat[], query: string): Chat[] {
  const normalized = normalizeProjectName(query);
  if (!normalized) return chats;
  return chats.map((chat) => {
    const title = normalizeProjectName(chat.title);
    const username = normalizeProjectName(chat.username ?? '');
    const folder = normalizeProjectName(chat.projectTitle ?? '');
    const detectedProject = normalizeProjectName(chat.detectedProjectName ?? '');
    const match = [title, username, folder, detectedProject].find((value) => value.includes(normalized));
    if (!match) return undefined;
    const rank = title === normalized ? 0 : title.startsWith(normalized) ? 1 : title.includes(normalized) ? 2 : 3;
    return { chat, rank };
  }).filter((entry): entry is { chat: Chat; rank: number } => !!entry)
    .sort((left, right) => left.rank - right.rank || left.chat.title.localeCompare(right.chat.title, 'ru'))
    .map((entry) => entry.chat);
}

function exactChatMatches(projectName: string, chats: Chat[]): Chat[] {
  const normalized = normalizeProjectName(projectName);
  if (!normalized) return [];
  return chats.filter((chat) => normalizeProjectName(chat.title) === normalized);
}

function exactProjectMatches(projectName: string, folders: CRMFolder[]): CRMFolder[] {
  const normalized = normalizeProjectName(projectName);
  if (!normalized) return [];
  return folders.filter((folder) => normalizeProjectName(folder.title) === normalized);
}

function integratorSourceLabel(value?: string): string {
  const raw = value?.trim() ?? '';
  if (!raw) return 'Источник не указан';
  const owner = raw.split(/[([]/, 1)[0]?.trim() || raw;
  const normalized = normalizeProjectName(owner).replace(/і/g, 'и');
  if (normalized.startsWith('даша')) return 'Даша';
  if (normalized.startsWith('дмитро') || normalized.startsWith('дима')) return 'Дмитро';
  if (normalized.startsWith('евгений') || normalized.startsWith('евген')) return 'Евгений';
  if (normalized.startsWith('женя')) return 'Женя';
  if (normalized.startsWith('тея')) return 'Тея';
  return owner;
}

function analyzeDuplicateRows(rows: ImportRow[]) {
  const seen = new Map<string, ImportRow>();
  const duplicateKeys = new Set<string>();
  const conflictingRows = new Set<string>();
  const pairs: DuplicatePair[] = [];
  rows.forEach((row) => {
    if (!row.chatID) return;
    const identity = `${row.projectID}\u0000${row.chatID}\u0000${normalizeProjectName(row.title ?? '')}\u0000${normalizeProjectName(row.login)}`;
    const first = seen.get(identity);
    if (first) {
      const passwordsDiffer = first.password !== row.password;
      duplicateKeys.add(row.rowKey);
      pairs.push({ row, duplicateOf: first, passwordsDiffer });
      if (passwordsDiffer) {
        conflictingRows.add(first.rowKey);
        conflictingRows.add(row.rowKey);
      }
    } else seen.set(identity, row);
  });
  return {
    duplicateKeys,
    conflictingRows,
    pairs,
    uniqueRows: rows.filter((row) => !duplicateKeys.has(row.rowKey)),
  };
}
