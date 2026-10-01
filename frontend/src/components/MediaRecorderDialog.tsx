'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Circle, LoaderCircle, Mic, Send, Square, Trash2, X } from 'lucide-react';

type RecorderKind = 'audio' | 'video';

export function MediaRecorderDialog({ kind, onClose, onSend }: {
  kind: RecorderKind;
  onClose: () => void;
  onSend: (
    file: File,
    meta: { duration: number },
  ) => Promise<void>;
}) {
  const [stream, setStream] = useState<MediaStream>();
  const [state, setState] = useState<'loading' | 'ready' | 'recording' | 'recorded' | 'sending' | 'error'>('loading');
  const [error, setError] = useState('');
  const [duration, setDuration] = useState(0);
  const [recording, setRecording] = useState<{ blob: Blob; url: string }>();
  const recorderRef = useRef<MediaRecorder | undefined>(undefined);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const recordedMsRef = useRef(0);

  useEffect(() => {
    let active = true;
    let acquired: MediaStream | undefined;
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('error');
      setError('Этот браузер не поддерживает запись медиа.');
      return undefined;
    }
    const constraints: MediaStreamConstraints = {
      audio: true,
      video: kind === 'video'
        ? {
            width: { ideal: 640 },
            height: { ideal: 640 },
            aspectRatio: { ideal: 1 },
            frameRate: { ideal: 30, max: 30 },
          }
        : false,
    };

    void navigator.mediaDevices.getUserMedia(constraints).then((nextStream) => {
      acquired = nextStream;
      if (!active) { nextStream.getTracks().forEach((track) => track.stop()); return; }
      setStream(nextStream);
      setState('ready');
    }).catch((reason) => {
      setState('error');
      setError(reason instanceof DOMException && reason.name === 'NotAllowedError'
        ? 'Доступ к микрофону или камере запрещён. Разрешите его в настройках браузера.'
        : 'Не удалось открыть микрофон или камеру. Проверьте подключение устройства.');
    });
    return () => { active = false; acquired?.getTracks().forEach((track) => track.stop()); };
  }, [kind]);

  // A callback ref: the live preview remounts after "Перезаписать".
  const attachPreview = useCallback((node: HTMLVideoElement | null) => {
    if (node && stream && node.srcObject !== stream) node.srcObject = stream;
  }, [stream]);

  useEffect(() => {
    if (state !== 'recording') return undefined;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - startedAt) / 1_000);
      setDuration(seconds);
      // Telegram video notes are limited to 60 seconds.
      if (kind === 'video' && seconds >= 60 && recorderRef.current?.state === 'recording') recorderRef.current.stop();
    }, 250);
    return () => window.clearInterval(timer);
  }, [kind, state]);

  const cleanup = () => {
    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.stop();
    }

    stream?.getTracks().forEach((track) => track.stop());
    if (recording) URL.revokeObjectURL(recording.url);
  };

  const close = () => { cleanup(); onClose(); };
  const start = () => {
    if (!stream || typeof MediaRecorder === 'undefined') {
      setState('error');
      setError('Этот браузер не поддерживает запись медиа.');
      return;
    }
    chunksRef.current = [];
    setDuration(0);
    // The raw camera frame is recorded as is: the backend centre-crops it
    // to a square and re-encodes it for Telegram, which draws the circle
    // itself. MP4 only, because macOS (AVFoundation) cannot read WebM.
    const preferredTypes = kind === 'video'
      ? videoNoteRecorderTypes
      : [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/mp4',
        ];

    const mimeType = preferredTypes.find((type) =>
      typeof MediaRecorder.isTypeSupported === 'function'
        ? MediaRecorder.isTypeSupported(type)
        : false
    );

    if (kind === 'video' && !mimeType?.startsWith('video/mp4')) {
      setState('error');
      setError('Этот браузер не умеет записывать MP4. Для Telegram-кружков используйте Chrome или Safari.');
      return;
    }

    const options: MediaRecorderOptions = {
      ...(mimeType ? { mimeType } : {}),
      ...(kind === 'video'
        ? {
            videoBitsPerSecond: 1_400_000,
            audioBitsPerSecond: 96_000,
          }
        : {
            audioBitsPerSecond: 96_000,
          }),
    };

    let recorder: MediaRecorder;

    try {
      recorder = new MediaRecorder(stream, options);
    } catch {
      // Bitrates are only hints; never fall back to the browser's default
      // container for video (WebM in Chrome).
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    }

    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
    recorder.onerror = () => {
      setState('error');
      setError('Запись прервана браузером.');
    };
    recorder.onstop = () => {
      recordedMsRef.current = Date.now() - startedAtRef.current;
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || (kind === 'video' ? 'video/mp4' : 'audio/webm') });
      if (recording) URL.revokeObjectURL(recording.url);
      setRecording({ blob, url: URL.createObjectURL(blob) });
      setState('recorded');
    };
    recorder.start(250);
    startedAtRef.current = Date.now();
    setState('recording');
  };
  const stop = () => recorderRef.current?.state === 'recording' && recorderRef.current.stop();
  const send = async () => {
    if (!recording) return;

    const blob = recording.blob;

    if (blob.size === 0) {
      setError('Запись получилась пустой. Попробуйте записать ещё раз.');
      return;
    }

    if (blob.size > 64 * 1024 * 1024) {
      setError(
        `Запись слишком большая: ${formatFileSize(blob.size)}. Максимум для текущей отправки — 64 МБ.`
      );
      return;
    }

    setState('sending');
    setError('');

    try {
      const type = blob.type || (
        kind === 'video'
          ? 'video/webm'
          : 'audio/webm'
      );

      const extension =
        type.includes('mp4')
          ? 'mp4'
          : 'webm';

      const file = new File(
        [blob],
        `${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}.${extension}`,
        { type },
      );

      // A hint only: the backend measures the re-encoded file itself.
      const recordedSeconds = recordedMsRef.current > 0
        ? Math.round(recordedMsRef.current / 1_000)
        : duration;
      await onSend(file, {
        duration: Math.min(60, Math.max(0, recordedSeconds)),
      });
      close();
    } catch (reason) {
      setState('recorded');
      setError(
        reason instanceof Error
          ? reason.message
          : 'Не удалось отправить запись.'
      );
    }
  };

  return (
    <div className="workspace-overlay recorder-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && state !== 'sending') close(); }}>
      <section className="recorder-dialog" role="dialog" aria-modal="true" aria-labelledby="recorder-title">
        <header>
          <span className="recorder-title-icon">{kind === 'video' ? <Camera size={17} /> : <Mic size={17} />}</span>
          <div><h2 id="recorder-title">{kind === 'video' ? 'Видео-сообщение' : 'Голосовое сообщение'}</h2><p>{kind === 'video' ? 'Отправится как Telegram-кружок' : 'Отправится как голосовое сообщение'}</p></div>
          <button type="button" className="overlay-close" onClick={close} disabled={state === 'sending'} aria-label="Закрыть"><X size={17} /></button>
        </header>
        <div className={`recorder-preview ${kind}`}>
          {kind === 'video' && !recording && <video className="recorder-live" ref={attachPreview} autoPlay muted playsInline />}
          {recording && (kind === 'video'
            ? <video className="recorder-recorded" src={recording.url} controls playsInline />
            : <audio src={recording.url} controls />)}

          {recording && (
            <span className="recording-file-size">
              {formatFileSize(recording.blob.size)}
            </span>
          )}
          {kind === 'audio' && !recording && <div className={`audio-orb ${state === 'recording' ? 'recording' : ''}`}><Mic size={30} /></div>}
          {state === 'loading' && <span className="recorder-loading"><LoaderCircle size={18} className="spin" /> Запрашиваем доступ…</span>}
          {state === 'recording' && <span className="recording-time"><i />{formatDuration(duration)}</span>}
          {state === 'error' && <p className="recorder-error">{error}</p>}
        </div>
        {error && state !== 'error' && <p className="recorder-error compact">{error}</p>}
        <footer>
          {state === 'ready' && <button type="button" className="recorder-primary" onClick={start}><Circle size={14} fill="currentColor" /> Начать запись</button>}
          {state === 'recording' && <button type="button" className="recorder-primary danger" onClick={stop}><Square size={13} fill="currentColor" /> Остановить</button>}
          {state === 'recorded' && <><button type="button" className="recorder-secondary" onClick={() => { if (recording) URL.revokeObjectURL(recording.url); setRecording(undefined); setState('ready'); setError(''); }}><Trash2 size={14} /> Перезаписать</button><button type="button" className="recorder-primary" onClick={() => void send()}><Send size={14} /> Отправить</button></>}
          {state === 'sending' && <button type="button" className="recorder-primary" disabled><LoaderCircle size={14} className="spin" /> Отправляем…</button>}
        </footer>
      </section>
    </div>
  );
}

export const videoNoteRecorderTypes = [
  'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
];

function formatDuration(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  }

  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}
