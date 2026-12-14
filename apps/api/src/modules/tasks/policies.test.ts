import { describe, expect, it } from 'vitest';
import { canDeleteTask, canViewTasks, canWriteTasks } from './policies.js';

describe('task policies', () => {
  it.each([
    // role, view, write, delete own, delete someone else's
    ['owner', true, true, true, true],
    ['admin', true, true, true, true],
    ['member', true, true, true, false],
    ['viewer', true, false, false, false],
  ] as const)('%s', (role, view, write, deleteOwn, deleteOther) => {
    expect(canViewTasks(role)).toBe(view);
    expect(canWriteTasks(role)).toBe(write);
    expect(canDeleteTask(role, true)).toBe(deleteOwn);
    expect(canDeleteTask(role, false)).toBe(deleteOther);
  });
});
