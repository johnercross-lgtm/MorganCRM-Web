'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import {
  Copy,
  Maximize2,
  MessageSquare,
  X,
} from 'lucide-react';

import { ChatAvatar } from './ChatAvatar';

import {
  FloatingPanel,
  MenuHeading,
  MenuItem,
  MenuSeparator,
  useAnchoredMenu,
} from './ui/Menu';

import type {
  Chat,
  CRMCatalog,
} from '@/lib/types';

type OrbPosition = {
  x: number;
  y: number;
};

type Props = {
  chats: Chat[];
  catalog: CRMCatalog;
  chatIDs: string[];
  onRestore: (chatID: string) => void;
  onPeek: (chatID: string) => void;
  onClose: (chatID: string) => void;
};

const POSITIONS_KEY =
  'morgancrm.chatOrbs.positions.v1';

const ORB_SIZE = 54;
const EDGE_GAP = 14;
const MAGNET_DISTANCE = 72;

export function ChatOrbs({
  chats,
  catalog,
  chatIDs,
  onRestore,
  onPeek,
  onClose,
}: Props) {
  const [positions, setPositions] =
    useState<Record<string, OrbPosition>>({});

  const [positionsReady, setPositionsReady] =
    useState(false);

  useEffect(() => {
    try {
      const raw =
        window.localStorage.getItem(
          POSITIONS_KEY,
        );

      if (raw) {
        const parsed = JSON.parse(raw);

        if (
          parsed
          && typeof parsed === 'object'
        ) {
          setPositions(parsed);
        }
      }
    } catch {
      // Positions are convenience only.
    }

    setPositionsReady(true);
  }, []);

  useEffect(() => {
    if (!positionsReady) return;

    try {
      window.localStorage.setItem(
        POSITIONS_KEY,
        JSON.stringify(positions),
      );
    } catch {
      // Storage may be unavailable.
    }
  }, [positions, positionsReady]);

  const byID = useMemo(
    () => new Map(
      chats.map((chat) => [chat.id, chat]),
    ),
    [chats],
  );

  const folderByID = useMemo(
    () => new Map(
      catalog.folders.map(
        (folder) => [folder.id, folder],
      ),
    ),
    [catalog.folders],
  );

  const visibleChats = chatIDs
    .map((id) => byID.get(id))
    .filter(
      (chat): chat is Chat => Boolean(chat),
    );

  const savePosition = (
    chatID: string,
    position: OrbPosition,
  ) => {
    setPositions((current) => ({
      ...current,
      [chatID]: position,
    }));
  };

  return (
    <div
      className="chat-orb-layer"
      aria-label="Свернутые диалоги"
    >
      {visibleChats.map((chat, index) => {
        const folder = chat.projectID
          ? folderByID.get(chat.projectID)
          : undefined;

        return (
          <ChatOrb
            key={chat.id}
            chat={chat}
            index={index}
            position={positions[chat.id]}
            tone={folder?.color}
            onMove={(position) =>
              savePosition(
                chat.id,
                position,
              )
            }
            onRestore={() =>
              onRestore(chat.id)
            }
            onPeek={() =>
              onPeek(chat.id)
            }
            onClose={() =>
              onClose(chat.id)
            }
          />
        );
      })}
    </div>
  );
}


function ChatOrb({
  chat,
  index,
  position,
  tone,
  onMove,
  onRestore,
  onPeek,
  onClose,
}: {
  chat: Chat;
  index: number;
  position?: OrbPosition;
  tone?: string;
  onMove: (position: OrbPosition) => void;
  onRestore: () => void;
  onPeek: () => void;
  onClose: () => void;
}) {
  const menu = useAnchoredMenu();

  const [livePosition, setLivePosition] =
    useState<OrbPosition | undefined>(
      position,
    );

  const drag = useRef<{
    pointerID: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | undefined>(undefined);

  useEffect(() => {
    setLivePosition(position);
  }, [position?.x, position?.y]);

  const style: CSSProperties =
    livePosition
      ? {
          left: livePosition.x,
          top: livePosition.y,
        }
      : {
          right: 18,
          top: 92 + index * 62,
        };

  const finishDrag = (
    element: HTMLButtonElement,
  ) => {
    const current = drag.current;

    if (!current) return;

    drag.current = undefined;

    if (!current.moved) {
      onRestore();
      return;
    }

    const rect =
      element.getBoundingClientRect();

    let x = rect.left;
    let y = rect.top;

    const maxX = Math.max(
      EDGE_GAP,
      window.innerWidth
        - ORB_SIZE
        - EDGE_GAP,
    );

    const maxY = Math.max(
      62,
      window.innerHeight
        - ORB_SIZE
        - EDGE_GAP,
    );

    x = Math.max(
      EDGE_GAP,
      Math.min(x, maxX),
    );

    y = Math.max(
      62,
      Math.min(y, maxY),
    );

    if (x < MAGNET_DISTANCE) {
      x = EDGE_GAP;
    }

    if (
      window.innerWidth
        - (x + ORB_SIZE)
      < MAGNET_DISTANCE
    ) {
      x = maxX;
    }

    const next = { x, y };

    setLivePosition(next);
    onMove(next);
  };

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (event.button !== 0) return;

    const rect =
      event.currentTarget
        .getBoundingClientRect();

    drag.current = {
      pointerID: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: rect.left,
      startY: rect.top,
      moved: false,
    };

    event.currentTarget.setPointerCapture(
      event.pointerId,
    );
  };

  const handlePointerMove = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    const current = drag.current;

    if (
      !current
      || current.pointerID
        !== event.pointerId
    ) {
      return;
    }

    const dx =
      event.clientX
      - current.startClientX;

    const dy =
      event.clientY
      - current.startClientY;

    if (
      Math.abs(dx) > 3
      || Math.abs(dy) > 3
    ) {
      current.moved = true;
    }

    if (!current.moved) return;

    const maxX = Math.max(
      EDGE_GAP,
      window.innerWidth
        - ORB_SIZE
        - EDGE_GAP,
    );

    const maxY = Math.max(
      62,
      window.innerHeight
        - ORB_SIZE
        - EDGE_GAP,
    );

    setLivePosition({
      x: Math.max(
        EDGE_GAP,
        Math.min(
          current.startX + dx,
          maxX,
        ),
      ),
      y: Math.max(
        62,
        Math.min(
          current.startY + dy,
          maxY,
        ),
      ),
    });
  };

  const handlePointerUp = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    const current = drag.current;

    if (
      !current
      || current.pointerID
        !== event.pointerId
    ) {
      return;
    }

    try {
      event.currentTarget
        .releasePointerCapture(
          event.pointerId,
        );
    } catch {
      // Capture may already have ended.
    }

    finishDrag(event.currentTarget);
  };

  const handlePointerCancel = (
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (
      drag.current?.pointerID
      !== event.pointerId
    ) {
      return;
    }

    drag.current = undefined;
    setLivePosition(position);
  };

  return (
    <>
      <button
        type="button"
        className={[
          'chat-orb',
          tone ? `tone-${tone}` : '',
          chat.unreadCount > 0
            ? 'has-unread'
            : '',
        ].filter(Boolean).join(' ')}
        style={style}
        title={`${chat.title} · перетащите или нажмите, чтобы открыть`}
        aria-label={`Свернутый диалог: ${chat.title}`}
        onPointerDown={
          handlePointerDown
        }
        onPointerMove={
          handlePointerMove
        }
        onPointerUp={
          handlePointerUp
        }
        onPointerCancel={
          handlePointerCancel
        }
        onKeyDown={(event) => {
          if (
            event.key === 'Enter'
            || event.key === ' '
          ) {
            event.preventDefault();
            onRestore();
          }
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();

          menu.openFromEvent(event);
        }}
      >
        <span className="chat-orb-ring" />

        <ChatAvatar
          id={chat.id}
          title={chat.title}
          fileID={chat.avatarFileID}
          className="chat-orb-avatar"
        />

        {chat.unreadCount > 0 && (
          <span className="chat-orb-unread">
            {chat.unreadCount > 99
              ? '99+'
              : chat.unreadCount}
          </span>
        )}

        <span className="chat-orb-handle">
          ···
        </span>
      </button>

      {menu.at && (
        <FloatingPanel
          at={menu.at}
          onClose={menu.close}
          align="end"
        >
          <div className="menu-panel">
            <MenuHeading>
              {chat.title}
            </MenuHeading>

            <MenuItem
              label="Развернуть"
              icon={
                <Maximize2 size={13} />
              }
              onClick={() => {
                onRestore();
                menu.close();
              }}
            />

            <MenuItem
              label="Быстрый просмотр"
              icon={
                <MessageSquare size={13} />
              }
              onClick={() => {
                onPeek();
                menu.close();
              }}
            />

            {chat.username && (
              <>
                <MenuSeparator />

                <MenuItem
                  label="Скопировать username"
                  icon={
                    <Copy size={13} />
                  }
                  hint={`@${chat.username}`}
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(
                        `@${chat.username}`,
                      );

                    menu.close();
                  }}
                />
              </>
            )}

            <MenuSeparator />

            <MenuItem
              label="Закрыть свернутый чат"
              icon={<X size={13} />}
              danger
              onClick={() => {
                onClose();
                menu.close();
              }}
            />
          </div>
        </FloatingPanel>
      )}
    </>
  );
}
