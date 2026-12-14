import { and, asc, desc, eq, gt, lt, or, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../infrastructure/database/client.js';
import {
  projectMembers,
  projects,
  users,
  type ProjectRole,
  type ProjectStatus,
} from '../../infrastructure/database/schema/index.js';

export type ProjectRow = {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

/** A project as seen by one member: the row plus that member's role. */
export type MemberProjectRow = ProjectRow & { role: ProjectRole };

export type MemberRow = {
  userId: string;
  displayName: string;
  email: string;
  role: ProjectRole;
  joinedAt: Date;
};

const projectColumns = {
  id: projects.id,
  name: projects.name,
  description: projects.description,
  status: projects.status,
  version: projects.version,
  createdAt: projects.createdAt,
  updatedAt: projects.updatedAt,
};

export async function insertProject(
  db: DbExecutor,
  input: { name: string; description: string; now: Date },
): Promise<ProjectRow> {
  const [row] = await db
    .insert(projects)
    .values({
      name: input.name,
      description: input.description,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning(projectColumns);
  if (!row) throw new Error('Project insert returned no row');
  return row;
}

/**
 * The project and the caller's role, or null when the caller is not a member. Scoped by
 * construction: there is no way to read a project without a membership row (no IDOR path).
 */
export async function selectProjectForMember(
  db: DbExecutor,
  projectId: string,
  userId: string,
): Promise<MemberProjectRow | null> {
  const [row] = await db
    .select({ ...projectColumns, role: projectMembers.role })
    .from(projects)
    .innerJoin(
      projectMembers,
      and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)),
    )
    .where(eq(projects.id, projectId))
    .limit(1);
  return row ?? null;
}

/**
 * Row-locks the project for the rest of the transaction, serializing changes to it and its
 * members. Its own statement on purpose: under READ COMMITTED, the next statement takes a new
 * snapshot, so it sees what a transaction that held the lock before committed. (A locking join
 * would re-check only the locked row and keep a stale membership row.)
 */
export async function lockProject(db: DbExecutor, projectId: string): Promise<void> {
  await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .for('update');
}

/** The caller's projects with one status, newest first (uuidv7 ids sort by creation time). */
export async function selectProjectsForMember(
  db: DbExecutor,
  input: { userId: string; status: ProjectStatus; limit: number; afterId?: string },
): Promise<MemberProjectRow[]> {
  return db
    .select({ ...projectColumns, role: projectMembers.role })
    .from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(
      and(
        eq(projectMembers.userId, input.userId),
        eq(projects.status, input.status),
        input.afterId === undefined ? undefined : lt(projects.id, input.afterId),
      ),
    )
    .orderBy(desc(projects.id))
    .limit(input.limit);
}

/** Applies a change only if `expectedVersion` is still current; null otherwise. */
export async function updateProjectIfVersion(
  db: DbExecutor,
  input: {
    id: string;
    expectedVersion: number;
    changes: Partial<Pick<ProjectRow, 'name' | 'description' | 'status'>>;
    now: Date;
  },
): Promise<ProjectRow | null> {
  const [row] = await db
    .update(projects)
    .set({ ...input.changes, version: sql`${projects.version} + 1`, updatedAt: input.now })
    .where(and(eq(projects.id, input.id), eq(projects.version, input.expectedVersion)))
    .returning(projectColumns);
  return row ?? null;
}

export async function deleteProjectRow(db: DbExecutor, id: string): Promise<void> {
  await db.delete(projects).where(eq(projects.id, id));
}

// --- members ---------------------------------------------------------------------------------

export async function insertMember(
  db: DbExecutor,
  input: { projectId: string; userId: string; role: ProjectRole; now: Date },
): Promise<boolean> {
  const rows = await db
    .insert(projectMembers)
    .values({
      projectId: input.projectId,
      userId: input.userId,
      role: input.role,
      createdAt: input.now,
    })
    .onConflictDoNothing()
    .returning({ userId: projectMembers.userId });
  return rows.length === 1;
}

export async function selectMember(
  db: DbExecutor,
  projectId: string,
  userId: string,
): Promise<MemberRow | null> {
  const [row] = await db
    .select({
      userId: projectMembers.userId,
      displayName: users.displayName,
      email: users.email,
      role: projectMembers.role,
      joinedAt: projectMembers.createdAt,
    })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)))
    .limit(1);
  return row ?? null;
}

/** Members in join order, then user id (keyset). One query, names joined (no N+1). */
export async function selectMembers(
  db: DbExecutor,
  input: { projectId: string; limit: number; after?: { joinedAt: Date; userId: string } },
): Promise<MemberRow[]> {
  const after = input.after;
  return db
    .select({
      userId: projectMembers.userId,
      displayName: users.displayName,
      email: users.email,
      role: projectMembers.role,
      joinedAt: projectMembers.createdAt,
    })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.projectId, input.projectId),
        after === undefined
          ? undefined
          : or(
              gt(projectMembers.createdAt, after.joinedAt),
              and(
                eq(projectMembers.createdAt, after.joinedAt),
                gt(projectMembers.userId, after.userId),
              ),
            ),
      ),
    )
    .orderBy(asc(projectMembers.createdAt), asc(projectMembers.userId))
    .limit(input.limit);
}

export async function updateMemberRole(
  db: DbExecutor,
  projectId: string,
  userId: string,
  role: ProjectRole,
): Promise<void> {
  await db
    .update(projectMembers)
    .set({ role })
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
}

export async function deleteMember(
  db: DbExecutor,
  projectId: string,
  userId: string,
): Promise<void> {
  await db
    .delete(projectMembers)
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
}
