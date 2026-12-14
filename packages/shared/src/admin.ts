import { z } from 'zod';
import { USER_ROLES } from './auth.js';
import { paginatedResponseSchema, paginationQuerySchema } from './pagination.js';

export const USER_STATUSES = ['active', 'locked', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

// --- users -----------------------------------------------------------------------------------

export const adminListUsersQuerySchema = paginationQuerySchema
  .extend({
    /** Part of the email or display name, case-insensitive. */
    q: z.string().trim().min(1).max(100).optional(),
    role: z.enum(USER_ROLES).optional(),
    status: z.enum(USER_STATUSES).optional(),
  })
  .strict();
export type AdminListUsersQuery = z.infer<typeof adminListUsersQuerySchema>;

/** What an admin sees of an account. Never the password hash or anything session-related. */
export const adminUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(USER_ROLES),
  status: z.enum(USER_STATUSES),
  emailVerifiedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const adminUserListResponseSchema = paginatedResponseSchema(adminUserSchema);

// --- audit log -------------------------------------------------------------------------------

/** An exact action ("auth.login.failure"), or a prefix ending in a dot ("auth."). */
export const auditActionFilterSchema = z
  .string()
  .regex(/^[a-z][a-z_]*(\.[a-z_]+)*\.?$/)
  .max(100);

export const adminListAuditLogsQuerySchema = paginationQuerySchema
  .extend({
    actorId: z.uuid().optional(),
    action: auditActionFilterSchema.optional(),
    resourceType: z
      .string()
      .regex(/^[a-z_]+$/)
      .max(50)
      .optional(),
    resourceId: z.uuid().optional(),
    /** Inclusive lower bound. */
    from: z.iso.datetime().optional(),
    /** Exclusive upper bound. */
    to: z.iso.datetime().optional(),
  })
  .strict()
  .refine((query) => !query.resourceId || query.resourceType, {
    error: 'resourceId needs resourceType',
    path: ['resourceId'],
  })
  .refine((query) => !query.from || !query.to || query.from < query.to, {
    error: 'from must be before to',
    path: ['from'],
  });
export type AdminListAuditLogsQuery = z.infer<typeof adminListAuditLogsQuerySchema>;

export const auditLogEntrySchema = z.object({
  id: z.uuid(),
  action: z.string(),
  actor: z.object({ id: z.uuid(), email: z.string(), displayName: z.string() }).nullable(),
  resourceType: z.string().nullable(),
  resourceId: z.uuid().nullable(),
  /** Small and secret-free by construction (checked when written). */
  metadata: z.record(z.string(), z.unknown()),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
  /** Microsecond precision, as stored. */
  createdAt: z.string(),
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

export const auditLogListResponseSchema = paginatedResponseSchema(auditLogEntrySchema);
