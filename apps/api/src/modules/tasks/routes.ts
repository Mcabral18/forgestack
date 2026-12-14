import {
  createTaskBodySchema,
  errorResponseSchema,
  listTasksQuerySchema,
  projectIdParamsSchema,
  taskIdParamsSchema,
  taskListResponseSchema,
  taskResponseSchema,
  updateTaskBodySchema,
} from '@forgestack/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../shared/app-error.js';
import type { Actor } from '../projects/index.js';
import type { TaskService } from './service.js';

export type TaskRoutesOptions = { tasks: TaskService };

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
 * Tasks under /api/v1: the collection nests under its project, a single task is top-level
 * (STACK.md §12.1). Authentication is deny-by-default; authorization lives in the service.
 */
export const taskRoutes: FastifyPluginCallbackZod<TaskRoutesOptions> = (app, options, done) => {
  const { tasks } = options;
  const tags = ['tasks'];

  app.addHook('onSend', (_request, reply, payload, next) => {
    void reply.header('cache-control', 'no-store');
    next(null, payload);
  });

  app.get(
    '/projects/:projectId/tasks',
    {
      schema: {
        tags,
        summary: 'List the tasks of a project, with filters, search and sort',
        params: projectIdParamsSchema,
        querystring: listTasksQuerySchema,
        response: { 200: taskListResponseSchema, ...errors },
      },
    },
    async (request) => {
      const page = await tasks.list(actorOf(request), request.params.projectId, request.query);
      return { success: true as const, data: page.items, meta: { pagination: page.pagination } };
    },
  );

  app.post(
    '/projects/:projectId/tasks',
    {
      schema: {
        tags,
        summary: 'Create a task (owner, admin, member)',
        params: projectIdParamsSchema,
        body: createTaskBodySchema,
        response: { 201: taskResponseSchema, ...writeErrors },
      },
    },
    async (request, reply) => {
      const task = await tasks.create(actorOf(request), request.params.projectId, request.body);
      return reply
        .status(201)
        .header('location', `/api/v1/tasks/${task.id}`)
        .send({ success: true as const, data: task });
    },
  );

  app.get(
    '/tasks/:taskId',
    {
      schema: {
        tags,
        summary: 'Get a task of a project I am a member of',
        params: taskIdParamsSchema,
        response: { 200: taskResponseSchema, ...errors },
      },
    },
    async (request) => {
      const task = await tasks.get(actorOf(request), request.params.taskId);
      return { success: true as const, data: task };
    },
  );

  app.patch(
    '/tasks/:taskId',
    {
      schema: {
        tags,
        summary: 'Edit, move or assign a task (owner, admin, member)',
        params: taskIdParamsSchema,
        body: updateTaskBodySchema,
        response: { 200: taskResponseSchema, ...writeErrors },
      },
    },
    async (request) => {
      const task = await tasks.update(actorOf(request), request.params.taskId, request.body);
      return { success: true as const, data: task };
    },
  );

  app.delete(
    '/tasks/:taskId',
    {
      schema: {
        tags,
        summary: 'Delete a task (owner, admin; members their own)',
        params: taskIdParamsSchema,
        response: { 204: z.null(), ...writeErrors },
      },
    },
    async (request, reply) => {
      await tasks.remove(actorOf(request), request.params.taskId);
      return reply.status(204).send(null);
    },
  );

  done();
};
