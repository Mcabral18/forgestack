import {
  addMemberBodySchema,
  changeMemberRoleBodySchema,
  createProjectBodySchema,
  errorResponseSchema,
  listMembersQuerySchema,
  listProjectsQuerySchema,
  projectIdParamsSchema,
  projectListResponseSchema,
  projectMemberListResponseSchema,
  projectMemberParamsSchema,
  projectMemberResponseSchema,
  projectResponseSchema,
  projectVersionBodySchema,
  transferOwnershipBodySchema,
  updateProjectBodySchema,
} from '@forgestack/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../shared/app-error.js';
import type { Actor, ProjectService } from './service.js';

export type ProjectRoutesOptions = { projects: ProjectService };

const errors = {
  400: errorResponseSchema,
  401: errorResponseSchema,
  403: errorResponseSchema,
  404: errorResponseSchema,
  429: errorResponseSchema,
  503: errorResponseSchema,
};
const writeErrors = { ...errors, 409: errorResponseSchema, 422: errorResponseSchema };

function actorOf(request: FastifyRequest): Actor {
  if (!request.session) throw new AppError('UNAUTHENTICATED', 401, 'Authentication required');
  return { userId: request.session.userId, ip: request.ip || null, requestId: request.id };
}

/**
 * Projects and members under /api/v1/projects. Authentication comes from deny-by-default (no
 * route here opts out); authorization lives in the service, scoped to the caller's membership.
 */
export const projectRoutes: FastifyPluginCallbackZod<ProjectRoutesOptions> = (
  app,
  options,
  done,
) => {
  const { projects } = options;
  const tags = ['projects'];

  app.addHook('onSend', (_request, reply, payload, next) => {
    void reply.header('cache-control', 'no-store');
    next(null, payload);
  });

  app.post(
    '/',
    {
      schema: {
        tags,
        summary: 'Create a project (you become its owner)',
        body: createProjectBodySchema,
        response: { 201: projectResponseSchema, ...writeErrors },
      },
    },
    async (request, reply) => {
      const project = await projects.create(actorOf(request), request.body);
      return reply.status(201).send({ success: true as const, data: project });
    },
  );

  app.get(
    '/',
    {
      schema: {
        tags,
        summary: 'List my projects, newest first',
        querystring: listProjectsQuerySchema,
        response: { 200: projectListResponseSchema, ...errors },
      },
    },
    async (request) => {
      const page = await projects.list(actorOf(request), request.query);
      return { success: true as const, data: page.items, meta: { pagination: page.pagination } };
    },
  );

  app.get(
    '/:projectId',
    {
      schema: {
        tags,
        summary: 'Get a project I am a member of',
        params: projectIdParamsSchema,
        response: { 200: projectResponseSchema, ...errors },
      },
    },
    async (request) => {
      const project = await projects.get(actorOf(request), request.params.projectId);
      return { success: true as const, data: project };
    },
  );

  app.patch(
    '/:projectId',
    {
      schema: {
        tags,
        summary: 'Rename or describe a project (owner, admin)',
        params: projectIdParamsSchema,
        body: updateProjectBodySchema,
        response: { 200: projectResponseSchema, ...writeErrors },
      },
    },
    async (request) => {
      const project = await projects.update(
        actorOf(request),
        request.params.projectId,
        request.body,
      );
      return { success: true as const, data: project };
    },
  );

  app.post(
    '/:projectId/archive',
    {
      schema: {
        tags,
        summary: 'Archive a project, making it read-only (owner)',
        params: projectIdParamsSchema,
        body: projectVersionBodySchema,
        response: { 200: projectResponseSchema, ...writeErrors },
      },
    },
    async (request) => {
      const project = await projects.archive(
        actorOf(request),
        request.params.projectId,
        request.body.version,
      );
      return { success: true as const, data: project };
    },
  );

  app.post(
    '/:projectId/restore',
    {
      schema: {
        tags,
        summary: 'Restore an archived project (owner)',
        params: projectIdParamsSchema,
        body: projectVersionBodySchema,
        response: { 200: projectResponseSchema, ...writeErrors },
      },
    },
    async (request) => {
      const project = await projects.restore(
        actorOf(request),
        request.params.projectId,
        request.body.version,
      );
      return { success: true as const, data: project };
    },
  );

  app.delete(
    '/:projectId',
    {
      preHandler: app.requireStepUp,
      schema: {
        tags,
        summary: 'Delete a project and everything in it (owner, recent step-up)',
        params: projectIdParamsSchema,
        response: { 204: z.null(), ...writeErrors },
      },
    },
    async (request, reply) => {
      await projects.remove(actorOf(request), request.params.projectId);
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/:projectId/transfer-ownership',
    {
      schema: {
        tags,
        summary: 'Hand the project to another member; you become an admin (owner)',
        params: projectIdParamsSchema,
        body: transferOwnershipBodySchema,
        response: { 200: projectResponseSchema, ...writeErrors },
      },
    },
    async (request) => {
      const project = await projects.transferOwnership(
        actorOf(request),
        request.params.projectId,
        request.body.userId,
      );
      return { success: true as const, data: project };
    },
  );

  // --- members -----------------------------------------------------------------------------

  app.get(
    '/:projectId/members',
    {
      schema: {
        tags,
        summary: 'List the members of a project',
        params: projectIdParamsSchema,
        querystring: listMembersQuerySchema,
        response: { 200: projectMemberListResponseSchema, ...errors },
      },
    },
    async (request) => {
      const page = await projects.listMembers(
        actorOf(request),
        request.params.projectId,
        request.query,
      );
      return { success: true as const, data: page.items, meta: { pagination: page.pagination } };
    },
  );

  app.post(
    '/:projectId/members',
    {
      schema: {
        tags,
        summary: 'Add a registered user by email (owner, admin; role ≤ yours)',
        params: projectIdParamsSchema,
        body: addMemberBodySchema,
        response: { 201: projectMemberResponseSchema, ...writeErrors },
      },
    },
    async (request, reply) => {
      const member = await projects.addMember(
        actorOf(request),
        request.params.projectId,
        request.body,
      );
      return reply.status(201).send({ success: true as const, data: member });
    },
  );

  app.patch(
    '/:projectId/members/:userId',
    {
      schema: {
        tags,
        summary: "Change a member's role (owner, admin; roles ≤ yours)",
        params: projectMemberParamsSchema,
        body: changeMemberRoleBodySchema,
        response: { 200: projectMemberResponseSchema, ...writeErrors },
      },
    },
    async (request) => {
      const member = await projects.changeMemberRole(
        actorOf(request),
        request.params.projectId,
        request.params.userId,
        request.body.role,
      );
      return { success: true as const, data: member };
    },
  );

  app.delete(
    '/:projectId/members/:userId',
    {
      schema: {
        tags,
        summary: 'Remove a member, or leave the project with your own user id',
        params: projectMemberParamsSchema,
        response: { 204: z.null(), ...writeErrors },
      },
    },
    async (request, reply) => {
      await projects.removeMember(
        actorOf(request),
        request.params.projectId,
        request.params.userId,
      );
      return reply.status(204).send(null);
    },
  );

  done();
};
