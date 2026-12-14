import type {
  AddMemberBody,
  AssignableProjectRole,
  CreateProjectBody,
  ListProjectsQuery,
  PaginationMeta,
  PaginationQuery,
  Project,
  ProjectRole,
  ProjectStatus,
  ProjectMember,
  UpdateProjectBody,
} from '@forgestack/shared';
import { z } from 'zod';
import type { Db, DbExecutor } from '../../infrastructure/database/client.js';
import { AppError } from '../../shared/app-error.js';
import type { Clock } from '../../shared/clock.js';
import { decodeCursor, toPage } from '../../shared/cursor.js';
import { recordAuditEvent, type AuditAction } from '../audit/index.js';
import { enqueueNotification } from '../notifications/index.js';
import { findActiveUserByEmail, findUserById } from '../users/index.js';
import { can, canManageMember, type ProjectAction } from './policies.js';
import {
  deleteMember,
  deleteProjectRow,
  insertMember,
  insertProject,
  lockProject,
  selectMember,
  selectMembers,
  selectProjectForMember,
  selectProjectsForMember,
  updateMemberRole,
  updateProjectIfVersion,
  type MemberProjectRow,
  type MemberRow,
  type ProjectRow,
} from './repository.js';

/** Who is acting, and the request details the audit log keeps. */
export type Actor = { userId: string; ip: string | null; requestId: string };

export type Page<T> = { items: T[]; pagination: PaginationMeta };

const projectCursorSchema = z.object({ id: z.uuid() }).strict();
const memberCursorSchema = z.object({ joinedAt: z.iso.datetime(), userId: z.uuid() }).strict();

const notFound = () => new AppError('RESOURCE_NOT_FOUND', 404, 'Project not found.');
const memberNotFound = () => new AppError('RESOURCE_NOT_FOUND', 404, 'Member not found.');
const forbidden = () =>
  new AppError('FORBIDDEN', 403, 'You do not have permission to do this in this project.');
const versionConflict = () =>
  new AppError(
    'VERSION_CONFLICT',
    409,
    'The project was changed by someone else. Reload it and try again.',
  );
const rule = (message: string) => new AppError('BUSINESS_RULE_VIOLATION', 422, message);

function toProject(row: ProjectRow, role: MemberProjectRow['role']): Project {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    version: row.version,
    role,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toMember(row: MemberRow, showEmail: boolean): ProjectMember {
  return {
    userId: row.userId,
    displayName: row.displayName,
    email: showEmail ? row.email : null,
    role: row.role,
    joinedAt: row.joinedAt.toISOString(),
  };
}

/** A user's role in a project and the project's status, for modules that live inside projects. */
export type ProjectMembership = {
  projectId: string;
  name: string;
  role: ProjectRole;
  status: ProjectStatus;
};

/**
 * Public lookup for other modules (tasks): the user's membership, or null when the user is not
 * a member or the project does not exist. Pass the transaction to read inside it.
 */
export async function findProjectMembership(
  executor: DbExecutor,
  projectId: string,
  userId: string,
): Promise<ProjectMembership | null> {
  const row = await selectProjectForMember(executor, projectId, userId);
  return row ? { projectId: row.id, name: row.name, role: row.role, status: row.status } : null;
}

export type ProjectService = ReturnType<typeof createProjectService>;

/**
 * Projects and their members (docs/ARCHITECTURE.md → Authorization model). Every method starts
 * from the caller's membership: a non-member gets 404, never 403, so project ids do not leak.
 * Check order: membership (404) → permission (403) → archived (422) → target (404) → rules.
 */
export function createProjectService(deps: { db: Db; clock: Clock }) {
  const { db, clock } = deps;

  async function membership(
    executor: DbExecutor,
    projectId: string,
    userId: string,
    lock = false,
  ): Promise<MemberProjectRow> {
    if (lock) await lockProject(executor, projectId);
    const project = await selectProjectForMember(executor, projectId, userId);
    if (!project) throw notFound();
    return project;
  }

  function authorize(project: MemberProjectRow, action: ProjectAction): void {
    if (!can(project.role, action)) throw forbidden();
  }

  function assertActive(project: MemberProjectRow): void {
    if (project.status !== 'active') {
      throw rule('The project is archived. Restore it before changing it.');
    }
  }

  function audit(
    executor: DbExecutor,
    actor: Actor,
    action: AuditAction,
    projectId: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    return recordAuditEvent(executor, {
      action,
      actorId: actor.userId,
      resourceType: 'project',
      resourceId: projectId,
      ...(metadata === undefined ? {} : { metadata }),
      ip: actor.ip,
      requestId: actor.requestId,
    });
  }

  /** The member a change is about (404 when the user is not a member). */
  async function targetMember(
    tx: DbExecutor,
    projectId: string,
    userId: string,
  ): Promise<MemberRow> {
    const member = await selectMember(tx, projectId, userId);
    if (!member) throw memberNotFound();
    return member;
  }

  async function setStatus(
    actor: Actor,
    projectId: string,
    expectedVersion: number,
    status: 'active' | 'archived',
  ): Promise<Project> {
    return db.transaction(async (tx) => {
      const project = await membership(tx, projectId, actor.userId, true);
      authorize(project, 'project.archive');
      if (project.status === status) {
        throw rule(
          status === 'archived'
            ? 'The project is already archived.'
            : 'The project is not archived.',
        );
      }
      const row = await updateProjectIfVersion(tx, {
        id: projectId,
        expectedVersion,
        changes: { status },
        now: clock(),
      });
      if (!row) throw versionConflict();
      await audit(
        tx,
        actor,
        status === 'archived' ? 'project.archive' : 'project.restore',
        projectId,
      );
      return toProject(row, project.role);
    });
  }

  return {
    /** Creates a project; the creator becomes its owner. */
    async create(actor: Actor, input: CreateProjectBody): Promise<Project> {
      return db.transaction(async (tx) => {
        const now = clock();
        const row = await insertProject(tx, { ...input, now });
        await insertMember(tx, { projectId: row.id, userId: actor.userId, role: 'owner', now });
        await audit(tx, actor, 'project.create', row.id);
        return toProject(row, 'owner');
      });
    },

    async get(actor: Actor, projectId: string): Promise<Project> {
      const project = await membership(db, projectId, actor.userId);
      return toProject(project, project.role);
    },

    /** The caller's projects, newest first. */
    async list(actor: Actor, query: ListProjectsQuery): Promise<Page<Project>> {
      const after = decodeCursor(query.cursor, projectCursorSchema);
      const rows = await selectProjectsForMember(db, {
        userId: actor.userId,
        status: query.status,
        limit: query.limit + 1,
        ...(after === undefined ? {} : { afterId: after.id }),
      });
      return toPage(
        rows,
        query.limit,
        (row) => toProject(row, row.role),
        (row) => ({ id: row.id }),
      );
    },

    async update(actor: Actor, projectId: string, input: UpdateProjectBody): Promise<Project> {
      return db.transaction(async (tx) => {
        const project = await membership(tx, projectId, actor.userId);
        authorize(project, 'project.update');
        assertActive(project);
        const changes = {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.description === undefined ? {} : { description: input.description }),
        };
        const row = await updateProjectIfVersion(tx, {
          id: projectId,
          expectedVersion: input.version,
          changes,
          now: clock(),
        });
        if (!row) throw versionConflict();
        await audit(tx, actor, 'project.update', projectId, { fields: Object.keys(changes) });
        return toProject(row, project.role);
      });
    },

    archive(actor: Actor, projectId: string, version: number): Promise<Project> {
      return setStatus(actor, projectId, version, 'archived');
    },

    restore(actor: Actor, projectId: string, version: number): Promise<Project> {
      return setStatus(actor, projectId, version, 'active');
    },

    /** Deletes the project and, by cascade, its memberships. The route asks for a step-up. */
    async remove(actor: Actor, projectId: string): Promise<void> {
      await db.transaction(async (tx) => {
        const project = await membership(tx, projectId, actor.userId, true);
        authorize(project, 'project.delete');
        await deleteProjectRow(tx, projectId);
        await audit(tx, actor, 'project.delete', projectId, { name: project.name });
      });
    },

    // --- members ---------------------------------------------------------------------------

    /** Members in join order. Emails only for those who manage members. */
    async listMembers(
      actor: Actor,
      projectId: string,
      query: PaginationQuery,
    ): Promise<Page<ProjectMember>> {
      const project = await membership(db, projectId, actor.userId);
      authorize(project, 'members.view');
      const after = decodeCursor(query.cursor, memberCursorSchema);
      const rows = await selectMembers(db, {
        projectId,
        limit: query.limit + 1,
        ...(after === undefined
          ? {}
          : { after: { joinedAt: new Date(after.joinedAt), userId: after.userId } }),
      });
      const showEmail = can(project.role, 'members.manage');
      return toPage(
        rows,
        query.limit,
        (row) => toMember(row, showEmail),
        (row) => ({ joinedAt: row.joinedAt.toISOString(), userId: row.userId }),
      );
    },

    /** Adds an active, verified user by email, with a role not above the actor's. */
    async addMember(actor: Actor, projectId: string, input: AddMemberBody): Promise<ProjectMember> {
      return db.transaction(async (tx) => {
        const project = await membership(tx, projectId, actor.userId, true);
        if (!canManageMember(project.role, null, input.role)) throw forbidden();
        assertActive(project);
        const user = await findActiveUserByEmail(tx, input.email);
        if (!user) throw new AppError('RESOURCE_NOT_FOUND', 404, 'No active user has this email.');
        const now = clock();
        const added = await insertMember(tx, { projectId, userId: user.id, role: input.role, now });
        if (!added) throw new AppError('CONFLICT', 409, 'This user is already a member.');
        await audit(tx, actor, 'project.member.add', projectId, {
          userId: user.id,
          role: input.role,
        });
        await enqueueNotification(tx, {
          userId: user.id,
          type: 'project.member_added',
          data: {
            projectId,
            projectName: project.name,
            role: input.role,
            actorName: (await findUserById(tx, actor.userId))?.displayName ?? '',
          },
        });
        return toMember(
          {
            userId: user.id,
            displayName: user.displayName,
            email: user.email,
            role: input.role,
            joinedAt: now,
          },
          true,
        );
      });
    },

    async changeMemberRole(
      actor: Actor,
      projectId: string,
      userId: string,
      role: AssignableProjectRole,
    ): Promise<ProjectMember> {
      return db.transaction(async (tx) => {
        const project = await membership(tx, projectId, actor.userId, true);
        authorize(project, 'members.manage');
        assertActive(project);
        const target = await targetMember(tx, projectId, userId);
        if (target.role === 'owner') {
          throw rule('The owner role changes only by transferring ownership.');
        }
        if (!canManageMember(project.role, target.role, role)) throw forbidden();
        if (target.role !== role) {
          await updateMemberRole(tx, projectId, userId, role);
          await audit(tx, actor, 'project.member.role_change', projectId, {
            userId,
            from: target.role,
            to: role,
          });
        }
        return toMember({ ...target, role }, true);
      });
    },

    /** Removes a member, or lets a member leave. The owner cannot leave: transfer first. */
    async removeMember(actor: Actor, projectId: string, userId: string): Promise<void> {
      await db.transaction(async (tx) => {
        const project = await membership(tx, projectId, actor.userId, true);
        const leaving = userId === actor.userId;
        if (leaving) {
          if (project.role === 'owner') {
            throw rule('The owner cannot leave the project. Transfer ownership first.');
          }
        } else {
          authorize(project, 'members.manage');
          assertActive(project);
        }
        const target = await targetMember(tx, projectId, userId);
        if (!leaving) {
          if (target.role === 'owner') throw rule('The owner cannot be removed.');
          if (!canManageMember(project.role, target.role)) throw forbidden();
        }
        await deleteMember(tx, projectId, userId);
        await audit(tx, actor, 'project.member.remove', projectId, {
          userId,
          role: target.role,
          ...(leaving ? { left: true } : {}),
        });
      });
    },

    /**
     * Hands the project to another member. The old owner becomes an admin. The project row is
     * locked, and the demotion runs before the promotion, so the one-owner index always holds.
     */
    async transferOwnership(actor: Actor, projectId: string, userId: string): Promise<Project> {
      return db.transaction(async (tx) => {
        const project = await membership(tx, projectId, actor.userId, true);
        authorize(project, 'project.transfer');
        assertActive(project);
        if (userId === actor.userId) throw rule('You already own this project.');
        const target = await targetMember(tx, projectId, userId);
        await updateMemberRole(tx, projectId, actor.userId, 'admin');
        await updateMemberRole(tx, projectId, userId, 'owner');
        await audit(tx, actor, 'project.ownership.transfer', projectId, {
          from: actor.userId,
          to: userId,
          previousRole: target.role,
        });
        return toProject(project, 'admin');
      });
    },
  };
}
