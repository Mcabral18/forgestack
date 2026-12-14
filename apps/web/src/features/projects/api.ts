import {
  projectListResponseSchema,
  projectMemberListResponseSchema,
  projectMemberResponseSchema,
  projectResponseSchema,
  type AddMemberBody,
  type AssignableProjectRole,
  type CreateProjectBody,
  type Project,
  type ProjectMember,
  type ProjectStatus,
} from '@forgestack/shared';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiRequest } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';

const noContent = z.undefined();
const PAGE_SIZE = 20;

const projectPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;
const memberPath = (projectId: string, userId: string) =>
  `${projectPath(projectId)}/members/${encodeURIComponent(userId)}`;

function listPath(base: string, params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

/** The caller's projects with one status, a page at a time (keyset cursor from the API). */
export const projectsQuery = (status: ProjectStatus) =>
  infiniteQueryOptions({
    queryKey: queryKeys.projects.list(status),
    queryFn: ({ pageParam, signal }) =>
      apiRequest(
        listPath('/projects', { status, limit: String(PAGE_SIZE), cursor: pageParam }),
        projectListResponseSchema,
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.pagination.nextCursor ?? undefined,
  });

export const projectQuery = (projectId: string) =>
  queryOptions({
    queryKey: queryKeys.projects.detail(projectId),
    queryFn: async ({ signal }) =>
      (await apiRequest(projectPath(projectId), projectResponseSchema, { signal })).data,
  });

export const membersQuery = (projectId: string) =>
  infiniteQueryOptions({
    queryKey: queryKeys.projects.members(projectId),
    queryFn: ({ pageParam, signal }) =>
      apiRequest(
        listPath(`${projectPath(projectId)}/members`, {
          limit: String(PAGE_SIZE),
          cursor: pageParam,
        }),
        projectMemberListResponseSchema,
        { signal },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.pagination.nextCursor ?? undefined,
  });

export async function createProject(body: CreateProjectBody): Promise<Project> {
  return (await apiRequest('/projects', projectResponseSchema, { method: 'POST', body })).data;
}

export async function updateProject(
  projectId: string,
  body: { name: string; description: string; version: number },
): Promise<Project> {
  return (
    await apiRequest(projectPath(projectId), projectResponseSchema, { method: 'PATCH', body })
  ).data;
}

export async function setProjectStatus(
  projectId: string,
  action: 'archive' | 'restore',
  version: number,
): Promise<Project> {
  return (
    await apiRequest(`${projectPath(projectId)}/${action}`, projectResponseSchema, {
      method: 'POST',
      body: { version },
    })
  ).data;
}

/** Needs a recent step-up: the API answers `REAUTH_REQUIRED` otherwise. */
export async function deleteProject(projectId: string): Promise<void> {
  await apiRequest(projectPath(projectId), noContent, { method: 'DELETE' });
}

export async function transferOwnership(projectId: string, userId: string): Promise<Project> {
  return (
    await apiRequest(`${projectPath(projectId)}/transfer-ownership`, projectResponseSchema, {
      method: 'POST',
      body: { userId },
    })
  ).data;
}

export async function addMember(projectId: string, body: AddMemberBody): Promise<ProjectMember> {
  return (
    await apiRequest(`${projectPath(projectId)}/members`, projectMemberResponseSchema, {
      method: 'POST',
      body,
    })
  ).data;
}

export async function changeMemberRole(
  projectId: string,
  userId: string,
  role: AssignableProjectRole,
): Promise<ProjectMember> {
  return (
    await apiRequest(memberPath(projectId, userId), projectMemberResponseSchema, {
      method: 'PATCH',
      body: { role },
    })
  ).data;
}

/** Removes a member; with the caller's own id this is "leave the project". */
export async function removeMember(projectId: string, userId: string): Promise<void> {
  await apiRequest(memberPath(projectId, userId), noContent, { method: 'DELETE' });
}
