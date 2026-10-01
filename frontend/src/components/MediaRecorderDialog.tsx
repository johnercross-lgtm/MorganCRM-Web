'use client';

import { useEffect, useRef, useState } from 'react';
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
  const videoRef = useRef<HTMLVideoElement>(null);
  const squareStreamRef = useRef<MediaStream | undefined>(undefined);
  const squareCanvasRef = useRef<HTMLCanvasElement | undefined>(undefined);
  const drawFrameRef = useRef<number | undefined>(undefined);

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

  useEffect(() => {
    if (videoRef.current && stream) videoRef.current.srcObject = stream;
  }, [stream]);

  useEffect(() => {
    if (state !== 'recording') return undefined;
    const startedAt = Date.now();
    const timer = window.setInterval(() => setDuration(Math.floor((Date.now() - startedAt) / 1_000)), 250);
    return () => window.clearInterval(timer);
  }, [state]);

  const stopSquarePipeline = () => {
    if (drawFrameRef.current !== undefined) {
      window.cancelAnimationFrame(drawFrameRef.current);
      drawFrameRef.current = undefined;
    }

    squareStreamRef.current?.getTracks().forEach(
      (track) => track.stop(),
    );

    squareStreamRef.current = undefined;
    squareCanvasRef.current = undefined;
  };

  const createSquareVideoStream = (): MediaStream => {
    const source = videoRef.current;

    if (!source) {
      throw new Error('Камера ещё не готова.');
    }

    stopSquarePipeline();

    const canvas = document.createElement('canvas');

    canvas.width = 640;
    canvas.height = 640;

    const context = canvas.getContext('2d');

    if (!context) {
      throw new Error(
        'Браузер не смог подготовить видеокружок.',
      );
    }

    squareCanvasRef.current = canvas;

    const draw = () => {
      const width = source.videoWidth;
      const height = source.videoHeight;

      context.save();

      context.clearRect(
        0,
        0,
        640,
        640,
      );

      context.fillStyle = '#000';
      context.fillRect(
        0,
        0,
        640,
        640,
      );

      context.beginPath();
      context.arc(
        320,
        320,
        320,
        0,
        Math.PI * 2,
      );
      context.clip();

      if (width > 0 && height > 0) {
        const sourceSize = Math.min(
          width,
          height,
        );

        const sourceX =
          (width - sourceSize) / 2;

        const sourceY =
          (height - sourceSize) / 2;

        context.drawImage(
          source,
          sourceX,
          sourceY,
          sourceSize,
          sourceSize,
          0,
          0,
          640,
          640,
        );
      }

      context.restore();

      drawFrameRef.current =
        window.requestAnimationFrame(draw);
    };

    draw();

    const output = canvas.captureStream(30);

    for (const audioTrack of stream?.getAudioTracks() ?? []) {
      output.addTrack(audioTrack.clone());
    }

    squareStreamRef.current = output;

    return output;
  };

  const cleanup = () => {
    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.stop();
    }

    stopSquarePipeline();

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
    let recordingStream = stream;

    if (kind === 'video') {
      try {
        recordingStream = createSquareVideoStream();
      } catch (reason) {
        setState('error');
        setError(
          reason instanceof Error
            ? reason.message
            : 'Не удалось подготовить видеокружок.',
        );
        return;
      }
    }

    const preferredTypes = kind === 'video'
      ? [
          'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
          'video/mp4',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ]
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
      recorder = new MediaRecorder(recordingStream, options);
    } catch {
      recorder = new MediaRecorder(recordingStream);
    }

    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
    recorder.onerror = () => {
      stopSquarePipeline();
      setState('error');
      setError('Запись прервана браузером.');
    };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || (kind === 'video' ? 'video/webm' : 'audio/webm') });
      stopSquarePipeline();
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

      await onSend(file, {
        duration: Math.min(60, Math.max(0, duration)),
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
          <div><h2 id="recorder-title">{kind === 'video' ? 'Видео-сообщение' : 'Голосовое сообщение'}</h2><p>Запись отправится как обычное Telegram-вложение</p></div>
          <button type="button" className="overlay-close" onClick={close} disabled={state === 'sending'} aria-label="Закрыть"><X size={17} /></button>
        </header>
        <div className={`recorder-preview ${kind}`}>
          {kind === 'video' && !recording && <video ref={videoRef} autoPlay muted playsInline />}
          {recording && (kind === 'video'
            ? <video src={recording.url} controls playsInline />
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

function formatDuration(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatFileSize(bytes: number) {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  }

  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}
