import { useInfiniteQuery } from '@tanstack/react-query';
import { membersQuery } from '../projects/api';

/**
 * The project's members loaded so far, for assignee pickers. Shares its cache with the members
 * screen. Large projects load more members there; an assignee not loaded yet keeps its name
 * from the task itself.
 */
export function useProjectMembers(projectId: string) {
  const members = useInfiniteQuery(membersQuery(projectId));
  return members.data?.pages.flatMap((page) => page.data) ?? [];
}
