import type { ProjectRole } from '@forgestack/shared';

const styles: Record<ProjectRole, string> = {
  owner: 'bg-amber-100 text-amber-900',
  admin: 'bg-sky-100 text-sky-900',
  member: 'bg-slate-100 text-slate-800',
  viewer: 'bg-slate-100 text-slate-600',
};

export function RoleBadge({ role }: { role: ProjectRole }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${styles[role]}`}>{role}</span>
  );
}
