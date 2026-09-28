'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Circle, LoaderCircle, Mic, Send, Square, Trash2, X } from 'lucide-react';

type RecorderKind = 'audio' | 'video';

export function MediaRecorderDialog({ kind, onClose, onSend }: {
  kind: RecorderKind;
  onClose: () => void;
  onSend: (file: File) => Promise<void>;
}) {
  const [stream, setStream] = useState<MediaStream>();
  const [state, setState] = useState<'loading' | 'ready' | 'recording' | 'recorded' | 'sending' | 'error'>('loading');
  const [error, setError] = useState('');
  const [duration, setDuration] = useState(0);
  const [recording, setRecording] = useState<{ blob: Blob; url: string }>();
  const recorderRef = useRef<MediaRecorder | undefined>(undefined);
  const chunksRef = useRef<Blob[]>([]);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let active = true;
    let acquired: MediaStream | undefined;
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('error');
      setError('Этот браузер не поддерживает запись медиа.');
      return undefined;
    }
    void navigator.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' }).then((nextStream) => {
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

  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [stream]);

  useEffect(() => {
    if (state !== 'recording') return undefined;
    const startedAt = Date.now();
    const timer = window.setInterval(() => setDuration(Math.floor((Date.now() - startedAt) / 1_000)), 250);
    return () => window.clearInterval(timer);
  }, [state]);

  const cleanup = () => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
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
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
    recorder.onerror = () => { setState('error'); setError('Запись прервана браузером.'); };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || (kind === 'video' ? 'video/webm' : 'audio/webm') });
      if (recording) URL.revokeObjectURL(recording.url);
      setRecording({ blob, url: URL.createObjectURL(blob) });
      setState('recorded');
    };
    recorder.start(250);
    setState('recording');
  };
  const stop = () => recorderRef.current?.state === 'recording' && recorderRef.current.stop();
  const send = async () => {
    if (!recording) return;
    setState('sending');
    try {
      const extension = recording.blob.type.includes('mp4') ? 'mp4' : 'webm';
      await onSend(new File([recording.blob], `${kind}-${new Date().toISOString().replace(/[:.]/g, '-')}.${extension}`, { type: recording.blob.type }));
      close();
    } catch (reason) {
      setState('recorded');
      setError(reason instanceof Error ? reason.message : 'Не удалось отправить запись.');
    }
  };

  return (
    <div className="workspace-overlay recorder-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && state !== 'sending') close(); }}>
      <section className="recorder-dialog" role="dialog" aria-modal="true" aria-labelledby="recorder-title">
        <header>
          <span className="recorder-title-icon">{kind === 'video' ? <Camera size={17} /> : <Mic size={17} />}</span>
          <div><h2 id="recorder-title">{kind === 'video' ? 'Видео-сообщение' : 'Голосовое сообщение'}</h2><p>Запись отправится как обычное Telegram-вложение</p></div>
          <button type="button" className="overlay-close" onClick={close} disabled={state === 'sending'} aria-label="Закрыть"><X size={17} /></button>
        </header>
        <div className={`recorder-preview ${kind}`}>
          {kind === 'video' && !recording && <video ref={videoRef} autoPlay muted playsInline />}
          {recording && (kind === 'video'
            ? <video src={recording.url} controls playsInline />
            : <audio src={recording.url} controls />)}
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

function formatDuration(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
