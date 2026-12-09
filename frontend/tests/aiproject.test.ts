import { describe, expect, it } from 'vitest';
import { daysUntil, deadlineLabel, filterProjects, formatAge, sortProjects, statusTone, type ApProject, type ProjectFilter } from '@/lib/aiproject';

function project(partial: Partial<ApProject> & { id: string }): ApProject {
  return {
    name: `Проект ${partial.id}`, company: '', description: '', status: 'В роботі', warmth: '', integrator: null, manager: null, integratorId: null, managerId: null, startDate: null, endDate: null,
    createdAt: null, updatedAt: null, mine: true, mineReasons: ['integrator'], tasks: { open: 0, overdue: 0, done: 0, total: 0 }, nextDeadline: null,
    oldestOverdue: null, responsibles: [], lastActivity: null, idleDays: 0, sameNameCount: 1, links: [], url: `https://ai-project.app/projects/${partial.id}`,
    kanbanColumns: [], ...partial,
  };
}
const ALL: ProjectFilter = { query: '', status: '', responsible: '', scope: 'all', only: 'all' };

describe('AI Project list filters', () => {
  const list = [
    project({ id: 'a', name: 'AI(Amway)MyChatBot', company: 'Amway', mine: true, tasks: { open: 2, overdue: 1, done: 0, total: 2 }, responsibles: ['Denis'] }),
    project({ id: 'b', name: 'AI(Amway)MyChatBot', company: 'Amway', mine: false, status: 'Переговори', sameNameCount: 2 }),
    project({ id: 'c', name: 'Школа', company: 'Greenforest', status: 'Переговори', idleDays: 45, tasks: { open: 1, overdue: 0, done: 0, total: 1 } }),
    project({ id: 'd', name: 'Архів', status: 'Завершено', idleDays: 90 }),
  ];

  it('shows only my projects by default scope and all of them on request', () => {
    expect(filterProjects(list, { ...ALL, scope: 'mine' }).map((p) => p.id)).toEqual(['a', 'c', 'd']);
    expect(filterProjects(list, ALL)).toHaveLength(4);
  });

  it('keeps projects with the same name apart (they are different ids)', () => {
    expect(filterProjects(list, { ...ALL, query: 'amway' }).map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('searches name and company, case-insensitively', () => {
    expect(filterProjects(list, { ...ALL, query: 'GREENFOREST' }).map((p) => p.id)).toEqual(['c']);
  });

  it('filters by status and by the responsible taken from open tasks', () => {
    expect(filterProjects(list, { ...ALL, status: 'Переговори' }).map((p) => p.id)).toEqual(['b', 'c']);
    expect(filterProjects(list, { ...ALL, responsible: 'Denis' }).map((p) => p.id)).toEqual(['a']);
  });

  it('finds overdue, open and long-idle active projects, but not finished ones', () => {
    expect(filterProjects(list, { ...ALL, only: 'overdue' }).map((p) => p.id)).toEqual(['a']);
    expect(filterProjects(list, { ...ALL, only: 'open' }).map((p) => p.id)).toEqual(['a', 'c']);
    expect(filterProjects(list, { ...ALL, only: 'idle' }).map((p) => p.id)).toEqual(['c']);
  });

  it('puts projects with overdue tasks first, then the most recently active', () => {
    const sorted = sortProjects([
      project({ id: 'x', lastActivity: '2026-12-01T00:00:00Z' }),
      project({ id: 'y', lastActivity: '2026-12-08T00:00:00Z' }),
      project({ id: 'z', lastActivity: '2026-11-01T00:00:00Z', tasks: { open: 1, overdue: 2, done: 0, total: 1 } }),
    ]);
    expect(sorted.map((p) => p.id)).toEqual(['z', 'y', 'x']);
  });
});

describe('AI Project labels', () => {
  it('counts days to a deadline and words them', () => {
    expect(daysUntil('2026-12-12T00:00:00+00:00', '2026-12-09')).toBe(3);
    expect(deadlineLabel('2026-12-07T00:00:00+00:00', '2026-12-09')).toBe('просрочено на 2 дн');
    expect(deadlineLabel('2026-12-09', '2026-12-09')).toBe('сегодня');
    expect(deadlineLabel('2026-12-10', '2026-12-09')).toBe('завтра');
    expect(deadlineLabel(null, '2026-12-09')).toBe('без срока');
  });

  it('says how old the data is, and never invents an age', () => {
    expect(formatAge(null)).toBe('нет данных');
    expect(formatAge(10)).toBe('только что');
    expect(formatAge(5 * 60)).toBe('5 мин назад');
    expect(formatAge(3 * 3600)).toBe('3 ч назад');
  });

  it('colours statuses', () => {
    expect(statusTone('В роботі')).toBe('good');
    expect(statusTone('Переговори')).toBe('warm');
    expect(statusTone('Відхилено')).toBe('bad');
    expect(statusTone('Завершено')).toBe('muted');
  });
});
