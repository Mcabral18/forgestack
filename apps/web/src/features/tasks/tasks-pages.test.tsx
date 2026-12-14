import type { Project, ProjectMember, Task, TaskSummary } from '@forgestack/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  apiError,
  renderRoutes,
  sessionBody,
  stubApi,
  user,
  requestedUrls,
} from '../../test/render';
import { ProjectDetailPage } from '../projects/ProjectDetailPage';
import { TaskPage } from './TaskPage';

const PROJECT_ID = '01890000-0000-7000-8000-0000000000a1';
const TASK_ID = '01890000-0000-7000-8000-0000000000b1';
const OTHER_ID = '01890000-0000-7000-8000-000000000002';
const NOW = '2026-12-01T10:00:00.000Z';
const XSS = '<img src=x onerror="window.__pwned=1">';

const project = (overrides: Partial<Project> = {}): Project => ({
  id: PROJECT_ID,
  name: 'Apollo',
  description: '',
  status: 'active',
  version: 1,
  role: 'member',
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const summary = (overrides: Partial<TaskSummary> = {}): TaskSummary => ({
  id: TASK_ID,
  projectId: PROJECT_ID,
  title: 'Write tests',
  status: 'todo',
  priority: 1,
  assignee: null,
  dueDate: null,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const task = (overrides: Partial<Task> = {}): Task => ({
  ...summary(),
  description: 'Details',
  createdBy: user.id,
  ...overrides,
});

const bruno: ProjectMember = {
  userId: OTHER_ID,
  displayName: 'Bruno',
  email: null,
  role: 'member',
  joinedAt: NOW,
};

const page = <T,>(data: T[], nextCursor: string | null = null) => ({
  success: true,
  data,
  meta: { pagination: { limit: 25, nextCursor, hasMore: nextCursor !== null } },
});
const ok = (data: unknown) => ({ success: true, data });

function bodyOf(init: RequestInit): unknown {
  if (typeof init.body !== 'string') throw new Error('Expected a JSON string body');
  return JSON.parse(init.body);
}

const tasksPath = `/projects/${PROJECT_ID}/tasks`;
const isTaskList = (key: string) => key.startsWith(`GET ${tasksPath}`);
const query = (key: string) => new URLSearchParams(key.split('?')[1] ?? '');

describe('Tasks on the project page', () => {
  const routes = [{ path: '/projects/:projectId', Component: ProjectDetailPage }];

  function stub(
    tasks: (key: string) => { status: number; body?: unknown },
    role: Project['role'] = 'member',
  ) {
    return stubApi((key) => {
      if (key === `GET /projects/${PROJECT_ID}`)
        return { status: 200, body: ok(project({ role })) };
      if (key.startsWith(`GET /projects/${PROJECT_ID}/members`)) {
        return { status: 200, body: page([bruno]) };
      }
      if (isTaskList(key) || key === `POST ${tasksPath}`) return tasks(key);
      return { status: 200, body: sessionBody };
    });
  }

  it('lists tasks, renders an XSS title as text and loads more', async () => {
    const fetchMock = stub((key) =>
      query(key).get('cursor') === 'c1'
        ? { status: 200, body: page([summary({ id: OTHER_ID, title: 'Second page' })]) }
        : { status: 200, body: page([summary({ title: XSS })], 'c1') },
    );
    const { container } = renderRoutes(routes, `/projects/${PROJECT_ID}`);

    expect(await screen.findByRole('link', { name: XSS })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: 'Second page' })).toBeTruthy();
    const first = requestedUrls(fetchMock).find((u) => u.includes('/tasks'));
    expect(first).toBe(`/api/v1${tasksPath}?limit=25`);
  });

  it('sends the chosen filters and sort to the API and keeps them in the URL', async () => {
    const keys: string[] = [];
    stub((key) => {
      keys.push(key);
      return { status: 200, body: page([]) };
    });
    const { router } = renderRoutes(routes, `/projects/${PROJECT_ID}`);
    expect(await screen.findByText('No tasks yet.')).toBeTruthy();

    fireEvent.click(screen.getByRole('checkbox', { name: 'In progress' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'To do' }));
    fireEvent.change(screen.getAllByLabelText('Priority')[0] as HTMLElement, {
      target: { value: '3' },
    });
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'dueDate' } });
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: ' launch ' } });
    fireEvent.submit(screen.getByRole('search'));

    await waitFor(() => {
      const last = query(keys.at(-1) ?? '');
      expect(Object.fromEntries(last)).toEqual({
        status: 'todo,in_progress',
        priority: '3',
        sort: 'dueDate',
        q: 'launch',
        limit: '25',
      });
    });
    expect(router.state.location.search).toContain('status=todo%2Cin_progress');
    expect(await screen.findByText('No tasks match these filters.')).toBeTruthy();
  });

  it('shows a message instead of calling the API for an invalid filter in the URL', async () => {
    const fetchMock = stub(() => ({ status: 200, body: page([]) }));
    renderRoutes(routes, `/projects/${PROJECT_ID}?dueFrom=2026-12-10&dueTo=2026-12-01`);
    expect(await screen.findByText('"Due from" must not be after "Due to".')).toBeTruthy();
    expect(requestedUrls(fetchMock).some((url) => url.includes('/tasks'))).toBe(false);
  });

  it('groups the loaded tasks by status on the board', async () => {
    stub(() => ({
      status: 200,
      body: page([
        summary({ title: 'A', status: 'todo' }),
        summary({ id: OTHER_ID, title: 'B', status: 'done' }),
      ]),
    }));
    renderRoutes(routes, `/projects/${PROJECT_ID}?view=board`);
    const done = await screen.findByRole('region', { name: 'Done' });
    expect(within(done).getByRole('link', { name: 'B' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'To do' })).getByText('A')).toBeTruthy();
  });

  function boardStub(onPatch: (body: unknown) => { status: number; body?: unknown }) {
    const keys: string[] = [];
    stubApi((key, init) => {
      keys.push(key);
      if (key === `GET /projects/${PROJECT_ID}`) return { status: 200, body: ok(project()) };
      if (key.startsWith(`GET /projects/${PROJECT_ID}/members`)) {
        return { status: 200, body: page([bruno]) };
      }
      if (isTaskList(key)) return { status: 200, body: page([summary({ version: 4 })]) };
      if (key === `PATCH /tasks/${TASK_ID}`) return onPatch(bodyOf(init));
      return { status: 200, body: sessionBody };
    });
    return keys;
  }

  it('moves a card to another column by drag and drop, with its version', async () => {
    const patched: unknown[] = [];
    const keys = boardStub((body) => {
      patched.push(body);
      return { status: 200, body: ok(task({ status: 'in_progress', version: 5 })) };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}?view=board`);
    const todo = await screen.findByRole('region', { name: 'To do' });
    const card = within(todo).getByRole('link', { name: 'Write tests' }).closest('li');
    const target = screen.getByRole('region', { name: 'In progress' });
    let dragged = '';
    const dataTransfer = {
      setData: (_type: string, value: string) => {
        dragged = value;
      },
      getData: () => dragged,
      effectAllowed: '',
      dropEffect: '',
    };

    fireEvent.dragStart(card as HTMLElement, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    expect(await screen.findByText('Moved to In progress.')).toBeTruthy();
    expect(patched).toEqual([{ status: 'in_progress', version: 4 }]);
    await waitFor(() => {
      expect(keys.filter((k) => isTaskList(k)).length).toBeGreaterThan(1);
    });
  });

  it('moves a card from the keyboard menu and reports a version conflict', async () => {
    const patched: unknown[] = [];
    boardStub((body) => {
      patched.push(body);
      return { status: 409, body: apiError('VERSION_CONFLICT', 'Conflict') };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}?view=board`);
    fireEvent.click(await screen.findByRole('button', { name: 'Move Write tests' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move to Done' }));

    expect(await screen.findByText(/Someone else changed this task/)).toBeTruthy();
    expect(patched).toEqual([{ status: 'done', version: 4 }]);
  });

  it('offers no drag or move menu to a viewer', async () => {
    stub(() => ({ status: 200, body: page([summary()]) }), 'viewer');
    renderRoutes(routes, `/projects/${PROJECT_ID}?view=board`);
    const todo = await screen.findByRole('region', { name: 'To do' });
    const card = within(todo).getByRole('link', { name: 'Write tests' }).closest('li');
    expect(card?.getAttribute('draggable')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Move Write tests' })).toBeNull();
  });

  it('creates a task with the shared schema defaults', async () => {
    const posted: unknown[] = [];
    stubApi((key, init) => {
      if (key === `GET /projects/${PROJECT_ID}`) return { status: 200, body: ok(project()) };
      if (key.startsWith(`GET /projects/${PROJECT_ID}/members`)) {
        return { status: 200, body: page([bruno]) };
      }
      if (isTaskList(key)) return { status: 200, body: page([]) };
      if (key === `POST ${tasksPath}`) {
        posted.push(bodyOf(init));
        return { status: 201, body: ok(task()) };
      }
      return { status: 200, body: sessionBody };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}`);
    await screen.findByText('No tasks yet.');
    fireEvent.click(screen.getAllByRole('button', { name: 'New task' })[0] as HTMLElement);
    const form = await screen.findByRole('form', { name: 'New task' });

    const dialog = screen.getByRole('dialog', { name: 'New task' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    expect(within(form).getByLabelText('Title').getAttribute('aria-invalid')).toBe('true');
    expect(posted).toHaveLength(0);

    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: ' Ship it ' } });
    await within(form).findByRole('option', { name: 'Bruno' });
    fireEvent.change(within(form).getByLabelText('Assignee'), { target: { value: OTHER_ID } });
    fireEvent.change(within(form).getByLabelText('Due date'), { target: { value: '2026-12-31' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));

    expect(await screen.findByText('Task created.')).toBeTruthy();
    expect(posted).toEqual([
      {
        title: 'Ship it',
        description: '',
        status: 'todo',
        priority: 1,
        assigneeId: OTHER_ID,
        dueDate: '2026-12-31',
      },
    ]);
  });

  it('offers no task form to a viewer', async () => {
    stub(() => ({ status: 200, body: page([]) }), 'viewer');
    renderRoutes(routes, `/projects/${PROJECT_ID}`);
    await screen.findByText('No tasks yet.');
    expect(screen.queryByRole('form', { name: 'New task' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New task' })).toBeNull();
  });
});

describe('TaskPage', () => {
  const Here = ({ name }: { name: string }) => <p>page:{name}</p>;
  const routes = [
    { path: '/tasks/:taskId', Component: TaskPage },
    { path: '/projects/:projectId', element: <Here name="project" /> },
  ];
  const taskKey = `/tasks/${TASK_ID}`;

  function stub(
    t: Task,
    p: Project,
    extra: (key: string, init: RequestInit) => { status: number; body?: unknown } | null = () =>
      null,
  ) {
    return stubApi((key, init) => {
      const custom = extra(key, init);
      if (custom) return custom;
      if (key === `GET ${taskKey}`) return { status: 200, body: ok(t) };
      if (key === `GET /projects/${PROJECT_ID}`) return { status: 200, body: ok(p) };
      if (key.startsWith(`GET /projects/${PROJECT_ID}/members`)) {
        return { status: 200, body: page([bruno]) };
      }
      return { status: 200, body: sessionBody };
    });
  }

  it('renders an XSS title and description as text', async () => {
    // Read-only view: the description is shown as a paragraph.
    stub(task({ title: XSS, description: XSS }), project({ role: 'viewer' }));
    const { container } = renderRoutes(routes, taskKey);
    expect(await screen.findByRole('heading', { name: XSS })).toBeTruthy();
    expect(screen.getByText(XSS, { selector: 'p' })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });

  it('says "not found" for a task the caller cannot see', async () => {
    stubApi((key) =>
      key === `GET ${taskKey}`
        ? { status: 404, body: apiError('RESOURCE_NOT_FOUND', 'Task not found.') }
        : { status: 200, body: sessionBody },
    );
    renderRoutes(routes, taskKey);
    expect(await screen.findByText('This task does not exist or you cannot see it.')).toBeTruthy();
  });

  it('on a version conflict keeps the edits and saves again with the latest version', async () => {
    let version = 1;
    const patches: unknown[] = [];
    stubApi((key, init) => {
      if (key === `GET ${taskKey}`) return { status: 200, body: ok(task({ version })) };
      if (key === `GET /projects/${PROJECT_ID}`) return { status: 200, body: ok(project()) };
      if (key.startsWith(`GET /projects/${PROJECT_ID}/members`)) {
        return { status: 200, body: page([bruno]) };
      }
      if (key === `PATCH ${taskKey}`) {
        patches.push(bodyOf(init));
        if (patches.length === 1) {
          version = 2;
          return { status: 409, body: apiError('VERSION_CONFLICT', 'Conflict') };
        }
        return { status: 200, body: ok(task({ status: 'done', version: 3 })) };
      }
      return { status: 200, body: sessionBody };
    });
    renderRoutes(routes, taskKey);
    await screen.findByRole('heading', { name: 'Write tests' });

    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save task' }));
    expect(await screen.findByText(/Someone else changed this task/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>('Status').value).toBe('done');

    await waitFor(() => {
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save task' }).disabled).toBe(
        false,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save task' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(patches).toEqual([
      expect.objectContaining({ status: 'done', version: 1 }),
      expect.objectContaining({ status: 'done', version: 2 }),
    ]);
  });

  it('lets a member delete their own task and returns to the project', async () => {
    stub(task(), project(), (key) => (key === `DELETE ${taskKey}` ? { status: 204 } : null));
    renderRoutes(routes, taskKey);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete task' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('page:project')).toBeTruthy();
  });

  it("does not offer a member to delete someone else's task", async () => {
    stub(task({ createdBy: OTHER_ID }), project());
    renderRoutes(routes, taskKey);
    await screen.findByRole('button', { name: 'Save task' });
    expect(screen.queryByRole('button', { name: 'Delete task' })).toBeNull();
  });

  it('shows a read-only view to a viewer', async () => {
    stub(task({ assignee: { id: OTHER_ID, displayName: 'Bruno' } }), project({ role: 'viewer' }));
    renderRoutes(routes, taskKey);
    expect(await screen.findByText('Bruno')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save task' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete task' })).toBeNull();
  });
});
