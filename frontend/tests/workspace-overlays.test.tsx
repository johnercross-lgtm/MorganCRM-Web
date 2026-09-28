import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceCommandOverlay } from '@/components/WorkspaceOverlays';
import type { MessagePage } from '@/lib/types';
import { makeChat } from './factories';

describe('Workspace command overlay', () => {
  it('keeps searching while a chat history page is still loading', async () => {
    const onOpenChat = vi.fn();
    const pages = { 'chat-1': undefined } as unknown as Record<string, MessagePage>;

    render(
      <WorkspaceCommandOverlay
        mode="search"
        chats={[makeChat({ id: 'chat-1', title: 'Андрей Маслаков' })]}
        pages={pages}
        onClose={vi.fn()}
        onOpenChat={onOpenChat}
      />,
    );

    await userEvent.type(screen.getByRole('textbox', { name: 'Глобальный поиск' }), 'Маслаков');
    await userEvent.keyboard('{Enter}');

    expect(onOpenChat).toHaveBeenCalledWith('chat-1', undefined);
  });
});
