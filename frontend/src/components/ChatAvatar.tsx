'use client';

import { api } from '@/lib/api';
import { avatarTone, initials } from '@/lib/crm';
import { useState, type CSSProperties } from 'react';

export function ChatAvatar({ id, title, fileID, className = '', style }: {
  id: string;
  title: string;
  fileID?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const [failedFileID, setFailedFileID] = useState<string>();
  const showPhoto = Boolean(fileID && failedFileID !== fileID);
  return (
    <span className={`chat-avatar avatar-${avatarTone(id)} ${showPhoto ? 'has-photo' : ''} ${className}`.trim()} style={style}>
      {showPhoto
        ? <img src={api.mediaURL(fileID!)} alt="" loading="lazy" onError={() => setFailedFileID(fileID)} />
        : initials(title)}
    </span>
  );
}
