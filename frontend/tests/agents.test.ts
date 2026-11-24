import { describe, expect, it } from 'vitest';
import { PROJECT_SECTIONS, baseName, formatSize, joinPath, parentPath, sectionOf } from '@/lib/agents';

describe('agent paths', () => {
  it('joins, splits and names paths relative to the root', () => {
    expect(joinPath('Palmy', '', 'docs', 'a.md')).toBe('Palmy/docs/a.md');
    expect(parentPath('Palmy/docs/a.md')).toBe('Palmy/docs');
    expect(parentPath('Palmy')).toBe('');
    expect(baseName('Palmy/docs/a.md')).toBe('a.md');
    expect(baseName('Palmy')).toBe('Palmy');
  });

  it('finds the section a path belongs to', () => {
    expect(sectionOf('Palmy/docs/a.md', 'Palmy')).toBe('docs');
    expect(sectionOf('Palmy/brief', 'Palmy')).toBe('brief');
    expect(sectionOf('Palmy/audit-2026', 'Palmy')).toBeUndefined();
    expect(sectionOf('Palmy', 'Palmy')).toBeUndefined();
    expect(PROJECT_SECTIONS.map((section) => section.id)).toEqual(['brief', 'bridge', 'docs', 'knowledge', 'artifacts', 'archive']);
  });

  it('writes sizes the way people read them', () => {
    expect(formatSize(12)).toBe('12 Б');
    expect(formatSize(2048)).toBe('2 КБ');
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 МБ');
    expect(formatSize(undefined)).toBe('');
  });
});

import { folderNameFromTitle, rankChatsForProject } from '@/lib/agents';

describe('naming a project after a chat', () => {
  it('turns a chat title into a safe folder name, like the server does', () => {
    expect(folderNameFromTitle('AI (Palmy) MyChatBot')).toBe('AI (Palmy) MyChatBot');
    expect(folderNameFromTitle('  AI/Продажи: тест\n  бот ')).toBe('AI-Продажи- тест бот');
    expect(folderNameFromTitle('..скрытая')).toBe('скрытая');
    expect(folderNameFromTitle('я'.repeat(300))).toHaveLength(120);
  });

  it('offers the linked chat first, then chats sharing words with the folder', () => {
    const chats = [
      { id: '1', title: 'Дар’я' },
      { id: '2', title: 'AI (HomeFort) MyChatBot' },
      { id: '3', title: 'Другой', agentProject: 'HomeFort' },
      { id: '4', title: 'HomeFort продажи' },
    ];
    expect(rankChatsForProject(chats, 'HomeFort', '').map((chat) => chat.id)).toEqual(['3', '2', '4', '1']);
    expect(rankChatsForProject([...chats, { id: '5', title: '   ' }, { id: '6', title: '..' }], 'HomeFort', '').map((chat) => chat.id)).toEqual(['3', '2', '4', '1']);
    expect(rankChatsForProject(chats, 'HomeFort', 'прод').map((chat) => chat.id)).toEqual(['4']);
  });
});

import { rankProjectsForMerge } from '@/lib/agents';

describe('merging projects', () => {
  it('suggests the folder that shares words with this one, never the folder itself', () => {
    const projects = [
      { name: 'Palmy' },
      { name: 'AI MBTN (виробництво весільних суконь Оксана Муха)' },
      { name: 'оксана муха стаб версия ' },
      { name: 'Royal' },
    ];
    expect(rankProjectsForMerge(projects, 'оксана муха стаб версия ', '').map((project) => project.name)[0])
      .toBe('AI MBTN (виробництво весільних суконь Оксана Муха)');
    expect(rankProjectsForMerge(projects, 'оксана муха стаб версия ', '').some((project) => project.name === 'оксана муха стаб версия ')).toBe(false);
    expect(rankProjectsForMerge(projects, 'Palmy', 'roy').map((project) => project.name)).toEqual(['Royal']);
  });
});
