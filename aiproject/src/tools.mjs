/**
 * The same operations described as tools, for the MCP server and the Morgan assistant that come later. Reading, and *planning* a
 * change (nothing is sent). There is deliberately no tool that confirms or executes a write: a person does that in the CRM window.
 * callTool refuses a name that is not in this list.
 */
export const TOOL_DEFINITIONS = Object.freeze([
  { name: 'list_projects', description: 'Проекты AI Project, доступные пользователю, со счётчиками задач и дедлайнами.', args: { force: 'boolean?' } },
  { name: 'get_project', description: 'Карточка проекта: задачи, встречи, лента активности.', args: { id: 'string' } },
  { name: 'find_project', description: 'Поиск проекта по названию или компании (подстрока, без учёта регистра).', args: { query: 'string' } },
  { name: 'overdue_tasks', description: 'Открытые просроченные задачи по всем проектам.', args: {} },
  { name: 'plan_create_task', description: 'Составить план создания задачи (ничего не отправляет; подтверждает человек в окне CRM).', args: { projectId: 'string', title: 'string', description: 'string?', priority: 'low|medium|high?', deadline: 'YYYY-MM-DD?', responsible: 'string?' } },
  { name: 'plan_update_task', description: 'Составить план изменения задачи: статус, срок, ответственный, приоритет, название, описание (ничего не отправляет).', args: { projectId: 'string', taskId: 'string', patch: '{status?,deadline?,responsible?,priority?,title?,description?}' } },
  { name: 'match_projects', description: 'Кандидаты на связывание с папкой/чатом CRM по названию. Ничего не связывает.', args: { queries: '[{key,name}]' } },
]);

export async function callTool(name, args, { ops, writer }) {
  switch (name) {
    case 'list_projects': return (await ops.overview({ force: args.force === true })).projects;
    case 'get_project': return ops.project(String(args.id ?? ''));
    case 'find_project': {
      const q = String(args.query ?? '').trim().toLowerCase();
      if (!q) return [];
      return (await ops.overview()).projects.filter((p) => `${p.name} ${p.company}`.toLowerCase().includes(q)).slice(0, 20);
    }
    case 'overdue_tasks': {
      const o = await ops.overview();
      const out = [];
      for (const p of o.projects.filter((x) => x.tasks.overdue > 0)) out.push({ project: p.name, projectId: p.id, overdue: p.tasks.overdue, oldest: p.oldestOverdue, url: p.url });
      return out;
    }
    case 'match_projects': return ops.match(args.queries ?? []);
    case 'plan_create_task': return writer.planCreate(args);
    case 'plan_update_task': return writer.planUpdate(args);
    default: throw Object.assign(new Error('Неизвестный инструмент.'), { status: 404 });
  }
}
