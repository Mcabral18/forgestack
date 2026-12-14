import {
  NOTIFICATION_TYPES as SHARED_NOTIFICATION_TYPES,
  PROJECT_ROLES as SHARED_PROJECT_ROLES,
  PROJECT_STATUSES as SHARED_PROJECT_STATUSES,
  TASK_STATUSES as SHARED_TASK_STATUSES,
  USER_ROLES as SHARED_USER_ROLES,
  USER_STATUSES as SHARED_USER_STATUSES,
} from '@forgestack/shared';
import { describe, expect, it } from 'vitest';
import {
  NOTIFICATION_TYPES,
  PROJECT_ROLES,
  PROJECT_STATUSES,
  TASK_STATUSES,
  USER_ROLES,
  USER_STATUSES,
} from '../../src/infrastructure/database/schema/index.js';

describe('enums shared by the database and the API contract', () => {
  it.each([
    ['global roles', USER_ROLES, SHARED_USER_ROLES],
    ['user statuses', USER_STATUSES, SHARED_USER_STATUSES],
    ['project roles', PROJECT_ROLES, SHARED_PROJECT_ROLES],
    ['project statuses', PROJECT_STATUSES, SHARED_PROJECT_STATUSES],
    ['task statuses', TASK_STATUSES, SHARED_TASK_STATUSES],
    ['notification types', NOTIFICATION_TYPES, SHARED_NOTIFICATION_TYPES],
  ])('keeps the %s CHECK values in sync', (_name, database, shared) => {
    expect(database).toEqual(shared);
  });
});
