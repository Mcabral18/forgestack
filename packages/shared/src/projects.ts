import { z } from 'zod';
import { emailSchema } from './auth.js';
import { successResponseSchema } from './envelope.js';
import { paginatedResponseSchema, paginationQuerySchema } from './pagination.js';

export const PROJECT_NAME_MAX_LENGTH = 100;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 2000;

export const PROJECT_STATUSES = ['active', 'archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** Ordered from most to least privileged. */
export const PROJECT_ROLES = ['owner', 'admin', 'member', 'viewer'] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];
/** Roles that can be granted when adding or changing a member (`owner` only by transfer). */
export const ASSIGNABLE_PROJECT_ROLES = ['admin', 'member', 'viewer'] as const;
export type AssignableProjectRole = (typeof ASSIGNABLE_PROJECT_ROLES)[number];

const projectName = z.string().trim().min(1).max(PROJECT_NAME_MAX_LENGTH);
const projectDescription = z.string().trim().max(PROJECT_DESCRIPTION_MAX_LENGTH);
const version = z.number().int().min(1);

export const projectIdParamsSchema = z.object({ projectId: z.uuid() }).strict();
export const projectMemberParamsSchema = z
  .object({ projectId: z.uuid(), userId: z.uuid() })
  .strict();

export const createProjectBodySchema = z
  .object({ name: projectName, description: projectDescription.default('') })
  .strict();
export type CreateProjectBody = z.infer<typeof createProjectBodySchema>;

/** Partial update. `version` is the one the client last saw (optimistic concurrency). */
export const updateProjectBodySchema = z
  .object({ name: projectName.optional(), description: projectDescription.optional(), version })
  .strict()
  .refine((body) => body.name !== undefined || body.description !== undefined, {
    error: 'Nothing to update',
    path: ['name'],
  });
export type UpdateProjectBody = z.infer<typeof updateProjectBodySchema>;

export const projectVersionBodySchema = z.object({ version }).strict();
export type ProjectVersionBody = z.infer<typeof projectVersionBodySchema>;

export const listProjectsQuerySchema = paginationQuerySchema
  .extend({ status: z.enum(PROJECT_STATUSES).default('active') })
  .strict();
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;

export const projectSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  status: z.enum(PROJECT_STATUSES),
  version: z.number().int(),
  /** The caller's role in this project. */
  role: z.enum(PROJECT_ROLES),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Project = z.infer<typeof projectSchema>;

export const projectResponseSchema = successResponseSchema(projectSchema);
export const projectListResponseSchema = paginatedResponseSchema(projectSchema);

// --- members ---------------------------------------------------------------------------------

export const addMemberBodySchema = z
  .object({ email: emailSchema, role: z.enum(ASSIGNABLE_PROJECT_ROLES) })
  .strict();
export type AddMemberBody = z.infer<typeof addMemberBodySchema>;

export const changeMemberRoleBodySchema = z
  .object({ role: z.enum(ASSIGNABLE_PROJECT_ROLES) })
  .strict();
export type ChangeMemberRoleBody = z.infer<typeof changeMemberRoleBodySchema>;

export const transferOwnershipBodySchema = z.object({ userId: z.uuid() }).strict();
export type TransferOwnershipBody = z.infer<typeof transferOwnershipBodySchema>;

export const listMembersQuerySchema = paginationQuerySchema.strict();

export const projectMemberSchema = z.object({
  userId: z.uuid(),
  displayName: z.string(),
  /** Only returned to owners and admins (they manage members by email). */
  email: z.string().nullable(),
  role: z.enum(PROJECT_ROLES),
  joinedAt: z.iso.datetime(),
});
export type ProjectMember = z.infer<typeof projectMemberSchema>;

export const projectMemberResponseSchema = successResponseSchema(projectMemberSchema);
export const projectMemberListResponseSchema = paginatedResponseSchema(projectMemberSchema);
