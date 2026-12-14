import type { Project, ProjectMember } from '@forgestack/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { apiError, renderRoutes, sessionBody, stubApi, user } from '../../test/render';
import { ProjectDetailPage } from './ProjectDetailPage';
import { ProjectsPage } from './ProjectsPage';

const PROJECT_ID = '01890000-0000-7000-8000-0000000000a1';
const OTHER_ID = '01890000-0000-7000-8000-000000000002';
const OWNER_ID = '01890000-0000-7000-8000-000000000003';
const NOW = '2026-12-01T10:00:00.000Z';
const XSS = '<img src=x onerror="window.__pwned=1">';

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: PROJECT_ID,
    name: 'Apollo',
    description: 'Moon',
    status: 'active',
    version: 1,
    role: 'owner',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function member(overrides: Partial<ProjectMember> = {}): ProjectMember {
  return {
    userId: OTHER_ID,
    displayName: 'Bruno',
    email: `${(overrides.displayName ?? 'Bruno').toLowerCase()}@example.com`,
    role: 'member',
    joinedAt: NOW,
    ...overrides,
  };
}

const page = <T,>(data: T[], nextCursor: string | null = null) => ({
  success: true,
  data,
  meta: { pagination: { limit: 20, nextCursor, hasMore: nextCursor !== null } },
});
const ok = (data: unknown) => ({ success: true, data });

function bodyOf(init: RequestInit): unknown {
  if (typeof init.body !== 'string') throw new Error('Expected a JSON string body');
  return JSON.parse(init.body);
}

function type(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

const Here = ({ name }: { name: string }) => <p>page:{name}</p>;

describe('ProjectsPage', () => {
  const routes = [
    { path: '/projects', Component: ProjectsPage },
    { path: '/projects/:projectId', element: <Here name="detail" /> },
  ];

  it('lists projects, renders stored XSS as text and loads the next page with the cursor', async () => {
    const fetchMock = stubApi((key) => {
      if (key === 'GET /projects?status=active&limit=20') {
        return { status: 200, body: page([project({ name: XSS, description: XSS })], 'c1') };
      }
      if (key === 'GET /projects?status=active&limit=20&cursor=c1') {
        return { status: 200, body: page([project({ id: OTHER_ID, name: 'Gemini' })]) };
      }
      return { status: 500 };
    });
    const { container } = renderRoutes(routes, '/projects');

    expect(await screen.findByRole('link', { name: XSS })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: 'Gemini' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shows the empty state of the archived tab', async () => {
    const fetchMock = stubApi((key) =>
      key === 'GET /projects?status=archived&limit=20'
        ? { status: 200, body: page([]) }
        : { status: 500 },
    );
    renderRoutes(routes, '/projects?status=archived');
    expect(await screen.findByText('No archived projects.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Archived' }).getAttribute('aria-current')).toBe(
      'page',
    );
    // Projects are created from the active tab only.
    expect(screen.queryByRole('button', { name: 'Create project' })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows a list error with the request id', async () => {
    stubApi(() => ({ status: 500, body: apiError('INTERNAL_ERROR', 'boom') }));
    renderRoutes(routes, '/projects');
    expect(await screen.findByText('Request ID: req-test')).toBeTruthy();
  });

  it('validates with the shared schema, then creates and opens the project', async () => {
    const fetchMock = stubApi((key) => {
      if (key.startsWith('GET /projects')) return { status: 200, body: page([]) };
      if (key === 'POST /projects') return { status: 201, body: ok(project()) };
      return { status: 500 };
    });
    renderRoutes(routes, '/projects');
    await screen.findByText(/no active projects/);

    fireEvent.click(screen.getAllByRole('button', { name: 'New project' })[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: 'New project' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create project' }));
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);

    type('Name', '  Apollo ');
    type('Description', 'Moon');
    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(await screen.findByText('page:detail')).toBeTruthy();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(bodyOf(post?.[1] ?? {})).toEqual({ name: 'Apollo', description: 'Moon' });
  });
});

describe('ProjectDetailPage', () => {
  const routes = [
    { path: '/projects', element: <Here name="projects" /> },
    { path: '/projects/:projectId', Component: ProjectDetailPage },
  ];
  const detailKey = `GET /projects/${PROJECT_ID}`;
  const membersKey = `GET /projects/${PROJECT_ID}/members?limit=20`;
  const me = member({ userId: user.id, displayName: user.displayName, role: 'owner' });

  it('says "not found" for a project the caller cannot see (404)', async () => {
    stubApi((key) =>
      key === detailKey
        ? { status: 404, body: apiError('RESOURCE_NOT_FOUND', 'Project not found.') }
        : { status: 200, body: sessionBody },
    );
    renderRoutes(routes, `/projects/${PROJECT_ID}`);
    expect(
      await screen.findByText('This project does not exist or you are not a member.'),
    ).toBeTruthy();
  });

  it('renders an XSS description and member name as text', async () => {
    stubApi((key) => {
      if (key === detailKey) return { status: 200, body: ok(project({ description: XSS })) };
      if (key === membersKey) {
        return { status: 200, body: page([me, member({ displayName: XSS })]) };
      }
      return { status: 200, body: sessionBody };
    });
    const { container } = renderRoutes(routes, `/projects/${PROJECT_ID}?tab=members`);
    expect(await screen.findByText(XSS, { selector: 'p' })).toBeTruthy();
    expect(await screen.findByText(XSS, { selector: 'p.truncate' })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });

  it('on a version conflict keeps the edits, loads the latest version and saves with it', async () => {
    let version = 1;
    let detailLoads = 0;
    const patches: unknown[] = [];
    stubApi((key, init) => {
      if (key === detailKey) {
        detailLoads += 1;
        return { status: 200, body: ok(project({ version })) };
      }
      if (key === membersKey) return { status: 200, body: page([me]) };
      if (key === `PATCH /projects/${PROJECT_ID}`) {
        patches.push(bodyOf(init));
        if (patches.length === 1) {
          version = 2; // someone else saved in the meantime
          return { status: 409, body: apiError('VERSION_CONFLICT', 'Conflict') };
        }
        return { status: 200, body: ok(project({ name: 'Artemis', version: 3 })) };
      }
      return { status: 200, body: sessionBody };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}?tab=settings`);
    await screen.findByRole('heading', { name: 'Apollo' });

    type('Name', 'Artemis');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Someone else changed this project/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Artemis');

    await waitFor(() => {
      expect(detailLoads).toBe(2);
      const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' });
      expect(save.disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(patches).toEqual([
      { name: 'Artemis', description: 'Moon', version: 1 },
      { name: 'Artemis', description: 'Moon', version: 2 },
    ]);
  });

  it('asks for the password again before deleting, then retries and leaves the page', async () => {
    let stepUpDone = false;
    const calls: string[] = [];
    stubApi((key) => {
      calls.push(key);
      if (key === detailKey) return { status: 200, body: ok(project()) };
      if (key === membersKey) return { status: 200, body: page([me]) };
      if (key === `DELETE /projects/${PROJECT_ID}`) {
        return stepUpDone
          ? { status: 204 }
          : { status: 401, body: apiError('REAUTH_REQUIRED', 'Confirm your password') };
      }
      if (key === 'POST /auth/reauthenticate') {
        stepUpDone = true;
        return { status: 204 };
      }
      return { status: 200, body: sessionBody };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}?tab=settings`);
    await screen.findByRole('heading', { name: 'Apollo' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const stepUp = await screen.findByRole('form', { name: 'Confirm your password' });
    fireEvent.change(within(stepUp).getByLabelText('Password'), {
      target: { value: 'correct horse battery staple' },
    });
    fireEvent.submit(stepUp);

    expect(await screen.findByText('page:projects')).toBeTruthy();
    expect(calls.filter((c) => c.startsWith('DELETE'))).toHaveLength(2);
  });

  it('hides editing and member management from a viewer, who can still leave', async () => {
    const fetchMock = stubApi((key) => {
      if (key === detailKey) return { status: 200, body: ok(project({ role: 'viewer' })) };
      if (key === membersKey) {
        return {
          status: 200,
          body: page([
            member({ userId: OWNER_ID, displayName: 'Olga', role: 'owner', email: null }),
            member({ userId: user.id, displayName: 'Ana', role: 'viewer', email: null }),
          ]),
        };
      }
      if (key === `DELETE /projects/${PROJECT_ID}/members/${user.id}`) return { status: 204 };
      return { status: 200, body: sessionBody };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}?tab=members`);
    await screen.findByText('Olga');

    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: /^Role for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete project' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: 'Leave project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('page:projects')).toBeTruthy();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(true);
  });

  it('lets an admin add members and change roles, but never offers owner or touches the owner', async () => {
    const posted: unknown[] = [];
    const patched: unknown[] = [];
    stubApi((key, init) => {
      if (key === detailKey) return { status: 200, body: ok(project({ role: 'admin' })) };
      if (key === membersKey) {
        return {
          status: 200,
          body: page([
            member({ userId: OWNER_ID, displayName: 'Olga', role: 'owner' }),
            member({ userId: user.id, displayName: 'Ana', role: 'admin' }),
            member(),
          ]),
        };
      }
      if (key === `POST /projects/${PROJECT_ID}/members`) {
        posted.push(bodyOf(init));
        return { status: 201, body: ok(member({ userId: OWNER_ID })) };
      }
      if (key === `PATCH /projects/${PROJECT_ID}/members/${OTHER_ID}`) {
        patched.push(bodyOf(init));
        return { status: 200, body: ok(member({ role: 'viewer' })) };
      }
      return { status: 200, body: sessionBody };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}?tab=members`);
    await screen.findByText('bruno@example.com');

    // Only Bruno is manageable: not the owner, not yourself.
    const roleSelects = screen.getAllByRole('combobox', { name: /^Role for/ });
    expect(roleSelects).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Make owner' })).toBeNull();
    const options = within(roleSelects[0] as HTMLElement)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options).toEqual(['admin', 'member', 'viewer']);

    fireEvent.change(screen.getByRole('combobox', { name: 'Role for Bruno' }), {
      target: { value: 'viewer' },
    });
    await waitFor(() => {
      expect(patched).toEqual([{ role: 'viewer' }]);
    });

    type('Email', ' Carla@Example.com ');
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'viewer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    expect(await screen.findByText('Member added.')).toBeTruthy();
    expect(posted).toEqual([{ email: 'carla@example.com', role: 'viewer' }]);
  });

  it('shows a business-rule error from the API', async () => {
    stubApi((key) => {
      if (key === detailKey) return { status: 200, body: ok(project({ role: 'admin' })) };
      if (key === membersKey) return { status: 200, body: page([member()]) };
      if (key === `POST /projects/${PROJECT_ID}/members`) {
        return {
          status: 422,
          body: apiError('BUSINESS_RULE_VIOLATION', 'That user is already a member.'),
        };
      }
      return { status: 200, body: sessionBody };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}?tab=members`);
    await screen.findByText('bruno@example.com');
    type('Email', 'bruno@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    expect(await screen.findByText('That user is already a member.')).toBeTruthy();
  });

  it('shows the archived notice and hides changes, with Restore for the owner', async () => {
    stubApi((key) => {
      if (key === detailKey) return { status: 200, body: ok(project({ status: 'archived' })) };
      if (key === membersKey) return { status: 200, body: page([me, member()]) };
      return { status: 200, body: sessionBody };
    });
    renderRoutes(routes, `/projects/${PROJECT_ID}?tab=settings`);
    expect(await screen.findByText(/archived and read-only/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore project' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Members' }));
    await screen.findByText('bruno@example.com');
    expect(screen.queryByRole('combobox', { name: /^Role for/ })).toBeNull();
  });
});
