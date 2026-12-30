'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, X } from 'lucide-react';

import { aiproject, type ApChatContext, type ApStatus } from '@/lib/aiproject';
import type { Chat, CRMFolder, Message } from '@/lib/types';
import { AIPROJECT_CHANGED_EVENT, folderChain, openAiProject } from '../AiProjectChatPanel';
import { selectionText } from '../MessageSelection';
import { NewTaskDialog } from './TaskEditor';

function firstLine(messages: Message[]): string {
  const text = messages.map((m) => m.text).find(Boolean)?.split('\n').find((l) => l.trim())?.trim() ?? '';
  return text.length > 90 ? `${text.slice(0, 89).trimEnd()}…` : text;
}

/**
 * "В AI Project" on selected messages: a new task in the chat's linked project, filled with what the client wrote. It goes
 * through the same reviewed write as every other change: nothing is sent until the person confirms the shown plan.
 */
export function TaskFromMessagesAiProject({ chat, catalogFolders, messages, onClose }: { chat: Chat; catalogFolders: CRMFolder[]; messages: Message[]; onClose: () => void }) {
  const [status, setStatus] = useState<ApStatus | null | undefined>();
  const [context, setContext] = useState<ApChatContext | null | undefined>();
  const folderIds = useMemo(() => folderChain(chat, catalogFolders), [chat, catalogFolders]);
  const agentName = chat.agentProject?.trim() || chat.detectedProjectName?.trim() || '';

  useEffect(() => {
    let alive = true;
    void aiproject.status().then(async (s) => {
      if (!alive) return;
      setStatus(s);
      const ready = s.consent && s.connection !== 'needs-consent' && s.connection !== 'needs-login';
      setContext(ready ? await aiproject.chatContext({ chatId: chat.id, alsoChatIds: chat.migratedFromChatID ? [chat.migratedFromChatID] : [], folderIds, agentName }).catch(() => null) : null);
    }).catch(() => { if (alive) { setStatus(null); setContext(null); } });
    return () => { alive = false; };
  }, [chat.id, folderIds, agentName]);

  const mine = context?.projects.filter((p) => p.mine) ?? [];
  const responsibles = [...new Set(mine.flatMap((p) => p.openTasks.map((t) => t.responsible)).filter((r): r is string => Boolean(r)))];

  if (status && context && status.writesEnabled && mine.length > 0) {
    return (
      <NewTaskDialog
        heading="Задача в AI Project"
        projectID={mine[0].id}
        projects={mine.map((p) => ({ id: p.id, name: p.name }))}
        responsibles={responsibles}
        initial={{ title: firstLine(messages), description: selectionText(messages, chat.title) }}
        onClose={onClose}
        onDone={() => window.dispatchEvent(new CustomEvent(AIPROJECT_CHANGED_EVENT))}
      />
    );
  }

  const why = status === undefined || context === undefined ? null
    : !status ? 'Сервис AI Project не запущен: перезапустите Morgan CRM.'
    : !status.consent || status.connection === 'needs-consent' || status.connection === 'needs-login' ? 'AI Project не подключён. Подключите его в разделе AI Project.'
    : !status.writesEnabled ? 'Запись в AI Project выключена. Включите её в карточке любого вашего проекта: «только чтение · включить запись».'
    : context && context.projects.length > 0 ? 'Задачи можно создавать только в своих проектах, а связанный с этим чатом проект — чужой.'
    : 'Этот чат не связан с проектом AI Project. Свяжите его в правой панели («Выбрать проект…»).';
  return createPortal(
    <div className="ap-modal-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ap-modal" role="dialog" aria-modal="true" aria-label="Задача в AI Project">
        <header><b>Задача в AI Project</b><button className="ap-icon" onClick={onClose} aria-label="Закрыть"><X size={14} /></button></header>
        <div className="ap-review">
          {why === null ? <p className="ap-muted"><LoaderCircle className="ap-spin" size={13} /> Проверяю проект этого чата…</p> : <p>{why}</p>}
          <footer>
            {why && status && !status.consent && <button className="ap-btn primary" onClick={() => { onClose(); openAiProject(); }}>Открыть раздел AI Project</button>}
            <button className="ap-btn" onClick={onClose}>Закрыть</button>
          </footer>
        </div>
      </div>
    </div>,
    document.body,
  );
}
