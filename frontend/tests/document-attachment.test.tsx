import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentAttachment } from '@/components/DocumentAttachment';
import { api } from '@/lib/api';
import { fileTypeLabel, formatBytes, publishFileProgress, resetFileProgress } from '@/lib/file-progress';
import type { FileProgress } from '@/lib/types';

const MB = 1024 * 1024;

function progress(partial: Partial<FileProgress> & { fileID: string }): FileProgress {
  return {
    size: 10 * MB, downloadedSize: 0, isDownloading: false, isDownloaded: false, canBeDownloaded: true, ...partial,
  };
}

describe('document download', () => {
  let clicks: string[];

  beforeEach(() => {
    resetFileProgress();
    clicks = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(`${this.getAttribute('href')}|${this.download}`);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the type and size before anything is downloaded', async () => {
    vi.spyOn(api, 'fileStatus').mockResolvedValue(progress({ fileID: '7' }));
    render(<DocumentAttachment fileID="7" name="Договор.pdf" mimeType="application/pdf" size={10 * MB} />);
    expect(screen.getByText('Договор.pdf')).toBeInTheDocument();
    expect(screen.getByText('PDF · 10 МБ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Скачать файл/ })).toBeInTheDocument();
  });

  it('draws the download as it happens and saves the file when it completes', async () => {
    vi.spyOn(api, 'fileStatus').mockResolvedValue(progress({ fileID: '8' }));
    vi.spyOn(api, 'startDownload').mockResolvedValue(progress({ fileID: '8', isDownloading: true }));
    render(<DocumentAttachment fileID="8" name="Отчёт.docx" size={10 * MB} />);

    await userEvent.click(screen.getByRole('button', { name: /Скачать файл/ }));
    expect(api.startDownload).toHaveBeenCalledWith('8');
    expect(screen.getByRole('button', { name: /Остановить загрузку/ })).toBeInTheDocument();

    act(() => publishFileProgress(progress({ fileID: '8', isDownloading: true, downloadedSize: 4 * MB })));
    expect(screen.getByText('4 МБ из 10 МБ · 40%')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
    expect(clicks).toHaveLength(0);

    act(() => publishFileProgress(progress({ fileID: '8', downloadedSize: 10 * MB, isDownloaded: true })));
    await waitFor(() => expect(clicks).toEqual(['/api/media/8|Отчёт.docx']));
    expect(screen.getByText('DOCX · 10 МБ · скачан')).toBeInTheDocument();
  });

  it('does not invent a percentage when Telegram has not said the size', async () => {
    vi.spyOn(api, 'fileStatus').mockResolvedValue(progress({ fileID: '9', size: 0 }));
    vi.spyOn(api, 'startDownload').mockResolvedValue(progress({ fileID: '9', size: 0, isDownloading: true }));
    render(<DocumentAttachment fileID="9" name="archive.zip" />);
    await userEvent.click(screen.getByRole('button', { name: /Скачать файл/ }));
    expect(screen.getByText('Загрузка…')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('stops a download on a second click, and then does not save it', async () => {
    vi.spyOn(api, 'fileStatus').mockResolvedValue(progress({ fileID: '10' }));
    vi.spyOn(api, 'startDownload').mockResolvedValue(progress({ fileID: '10', isDownloading: true }));
    const cancel = vi.spyOn(api, 'cancelDownload').mockResolvedValue(progress({ fileID: '10', downloadedSize: 2 * MB }));
    render(<DocumentAttachment fileID="10" name="big.mov" />);
    await userEvent.click(screen.getByRole('button', { name: /Скачать файл/ }));
    await userEvent.click(screen.getByRole('button', { name: /Остановить загрузку/ }));
    expect(cancel).toHaveBeenCalledWith('10');

    act(() => publishFileProgress(progress({ fileID: '10', downloadedSize: 10 * MB, isDownloaded: true })));
    expect(clicks).toHaveLength(0);
  });

  it('opens an already downloaded file straight away', async () => {
    vi.spyOn(api, 'fileStatus').mockResolvedValue(progress({ fileID: '11', isDownloaded: true, downloadedSize: 10 * MB }));
    render(<DocumentAttachment fileID="11" name="scan.pdf" />);
    await userEvent.click(await screen.findByRole('button', { name: /Сохранить файл/ }));
    expect(clicks).toEqual(['/api/media/11|scan.pdf']);
  });

  it('says why a download failed and offers to retry', async () => {
    vi.spyOn(api, 'fileStatus').mockResolvedValue(progress({ fileID: '12' }));
    vi.spyOn(api, 'startDownload').mockRejectedValue(new Error('Файл Telegram пока недоступен.'));
    render(<DocumentAttachment fileID="12" name="x.pdf" />);
    await userEvent.click(screen.getByRole('button', { name: /Скачать файл/ }));
    expect(await screen.findByText('Файл Telegram пока недоступен.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Повторить загрузку/ })).toBeInTheDocument();
  });

  it('never moves a finished download back to in progress on a late frame', () => {
    publishFileProgress(progress({ fileID: '13', isDownloaded: true, downloadedSize: 10 * MB }));
    vi.spyOn(api, 'fileStatus').mockResolvedValue(progress({ fileID: '13', isDownloaded: true }));
    render(<DocumentAttachment fileID="13" name="a.pdf" />);
    act(() => publishFileProgress(progress({ fileID: '13', isDownloading: true, downloadedSize: 3 * MB })));
    expect(screen.getByRole('button', { name: /Сохранить файл/ })).toBeInTheDocument();
  });
});

describe('file labels', () => {
  it('formats sizes the way a person reads them', () => {
    expect(formatBytes(512)).toBe('512 Б');
    expect(formatBytes(1536)).toBe('1,5 КБ');
    expect(formatBytes(10 * MB)).toBe('10 МБ');
    expect(formatBytes(0)).toBe('0 Б');
  });

  it('names the type from the file name, then from the MIME type', () => {
    expect(fileTypeLabel('report.final.xlsx')).toBe('XLSX');
    expect(fileTypeLabel('no-extension', 'application/pdf')).toBe('PDF');
    expect(fileTypeLabel(undefined, 'application/octet-stream')).toBe('Файл');
  });
});
