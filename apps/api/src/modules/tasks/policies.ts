import type { ProjectRole } from '@forgestack/shared';
import { can } from '../projects/index.js';

/**
 * Task permissions on top of the project matrix (docs/ARCHITECTURE.md → Authorization model).
 * Pure functions, tested as a matrix.
 */
export function canViewTasks(role: ProjectRole): boolean {
  return can(role, 'project.view');
}

export function canWriteTasks(role: ProjectRole): boolean {
  return can(role, 'task.create') && can(role, 'task.update');
}

/** Owners and admins delete any task; members only the ones they created. */
export function canDeleteTask(role: ProjectRole, isAuthor: boolean): boolean {
  return can(role, 'task.delete.any') || (isAuthor && can(role, 'task.delete.own'));
}
