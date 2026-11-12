import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayBoundaryISO, exportRequest, ExportHistoryDialog } from '@/components/ExportHistoryDialog';
import { api } from '@/lib/api';
import type { ChatExportJob } from '@/lib/types';

// Node's own experimental `localStorage` shadows jsdom's and is unusable here.
const storage = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  },
});

const options = { format: 'html' as const, includeMedia: false, from: '', to: '', latest: 500, messageIDs: [] as string[] };

describe('export request', () => {
  it('turns a local day into its first and last second', () => {
    const start = new Date(dayBoundaryISO('2026-11-06', false)!);
    const end = new Date(dayBoundaryISO('2026-11-06', true)!);
    expect([start.getDate(), start.getHours(), start.getMinutes()]).toEqual([6, 0, 0]);
    expect([end.getDate(), end.getHours(), end.getMinutes(), end.getSeconds()]).toEqual([6, 23, 59, 59]);
    expect(dayBoundaryISO('6.11.2026', false)).toBeUndefined();
  });

  it('asks only for what the scope needs and refuses an empty or reversed period', () => {
    expect(exportRequest('all', options)).toEqual({ format: 'html', includeMedia: undefined });
    expect(exportRequest('latest', { ...options, latest: 200, includeMedia: true })).toEqual({ format: 'html', includeMedia: true, limit: 200 });
    expect(exportRequest('selected', { ...options, messageIDs: ['4', '5'] })).toMatchObject({ messageIDs: ['4', '5'] });
    expect(exportRequest('selected', options)).toBeUndefined();
    expect(exportRequest('period', options)).toBeUndefined();
    expect(exportRequest('period', { ...options, from: '2026-11-07', to: '2026-11-01' })).toBeUndefined();
    expect(exportRequest('period', { ...options, from: '2026-11-01' })).toMatchObject({ from: expect.stringMatching(/Z$/), to: undefined });
  });
});

describe('ExportHistoryDialog', () => {
  afterEach(() => { vi.restoreAllMocks(); storage.clear(); });

  const job = (patch: Partial<ChatExportJob>): ChatExportJob => ({
    id: 'job-1', chatID: 'chat-1', state: 'running', phase: 'messages', fetched: 0, mediaTotal: 0, mediaDone: 0, mediaFailed: 0, ...patch,
  });

  it('starts, shows real progress, then saves the file by itself', async () => {
    const start = vi.spyOn(api, 'startExport').mockResolvedValue(job({}));
    vi.spyOn(api, 'exportStatus')
      .mockResolvedValueOnce(job({ fetched: 1200 }))
      .mockResolvedValue(job({ state: 'done', phase: 'done', fetched: 1234, fileName: 'Анна — история.txt', byteSize: 52_000 }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    render(<ExportHistoryDialog chatID="chat-1" chatTitle="Анна" onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('radio', { name: /TXT/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Выгрузить' }));
    expect(start).toHaveBeenCalledWith('chat-1', { format: 'txt', includeMedia: undefined });

    expect(await screen.findByText(/Собираю сообщения… 1\s200 сообщений/, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText(/Готово: 1\s234 сообщения/, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText('Анна — история.txt · 51 КБ')).toBeInTheDocument();
    expect(click).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storage.get('morgancrm.export.prefs') ?? '{}')).toMatchObject({ format: 'txt', includeMedia: false, mode: 'history' });
  });

  it('preselects a selection and sends exactly those messages, with files', async () => {
    const start = vi.spyOn(api, 'startExport').mockResolvedValue(job({}));
    vi.spyOn(api, 'exportStatus').mockResolvedValue(job({}));
    vi.spyOn(api, 'cancelExport').mockResolvedValue({ status: 'ok' });
    const view = render(<ExportHistoryDialog chatID="chat-1" chatTitle="Анна" selectedIDs={['7', '9']} onClose={vi.fn()} />);
    expect(screen.getByRole('radio', { name: /Выбранные сообщения/ })).toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: /С файлами/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Выгрузить' }));
    expect(start).toHaveBeenCalledWith('chat-1', { format: 'html', includeMedia: true, messageIDs: ['7', '9'] });
    // Closing while it runs stops the server-side job.
    view.unmount();
    await waitFor(() => expect(api.cancelExport).toHaveBeenCalledWith('job-1'));
  });

  it('a period preset fills both dates', async () => {
    render(<ExportHistoryDialog chatID="chat-1" chatTitle="Анна" onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('radio', { name: 'За период' }));
    await userEvent.click(screen.getByRole('button', { name: 'Этот год' }));
    expect(screen.getByLabelText('С даты')).toHaveValue(`${new Date().getFullYear()}-01-01`);
  });

  it('files only: no format, chosen kinds, and a folder to save into', async () => {
    vi.spyOn(api, 'systemFolders').mockResolvedValue({ folders: [{ title: 'Загрузки', path: '/Users/me/Downloads' }] });
    const start = vi.spyOn(api, 'startExport').mockResolvedValue(job({}));
    vi.spyOn(api, 'exportStatus').mockResolvedValue(job({ state: 'done', phase: 'done', fileCount: 3, savedTo: '/Users/me/Downloads/Анна', mediaFailed: 0 }));
    const reveal = vi.spyOn(api, 'revealPath').mockResolvedValue({ status: 'ok' });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    render(<ExportHistoryDialog chatID="chat-1" chatTitle="Анна" selectedIDs={['7', '9']} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Только файлы' }));
    expect(screen.queryByRole('radio', { name: /TXT/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Видео' }));
    await userEvent.click(await screen.findByRole('radio', { name: /Загрузки$/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Выгрузить' }));
    expect(start).toHaveBeenCalledWith('chat-1', {
      filesOnly: true, kinds: ['photo', 'audio', 'document'], saveTo: '/Users/me/Downloads', subfolder: true, messageIDs: ['7', '9'],
    });

    expect(await screen.findByText('Сохранено: 3 файла', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(click).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Показать в Finder/ }));
    expect(reveal).toHaveBeenCalledWith('/Users/me/Downloads/Анна');
  });

  it('files only without a folder hands the file to the browser', async () => {
    vi.spyOn(api, 'systemFolders').mockResolvedValue({ folders: [] });
    const start = vi.spyOn(api, 'startExport').mockResolvedValue(job({}));
    vi.spyOn(api, 'exportStatus').mockResolvedValue(job({}));
    vi.spyOn(api, 'cancelExport').mockResolvedValue({ status: 'ok' });
    storage.set('morgancrm.export.prefs', JSON.stringify({ mode: 'files' }));
    render(<ExportHistoryDialog chatID="chat-1" chatTitle="Анна" onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Выгрузить' }));
    expect(start).toHaveBeenLastCalledWith('chat-1', { filesOnly: true });
  });

  it('files only needs at least one kind', async () => {
    storage.set('morgancrm.export.prefs', JSON.stringify({ mode: 'files', kinds: ['photo'] }));
    vi.spyOn(api, 'systemFolders').mockResolvedValue({ folders: [] });
    render(<ExportHistoryDialog chatID="chat-1" chatTitle="Анна" onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Фото' }));
    expect(screen.getByRole('button', { name: 'Выгрузить' })).toBeDisabled();
  });
});
