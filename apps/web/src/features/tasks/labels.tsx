import type { TaskStatus } from '@forgestack/shared';

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  done: 'Done',
  cancelled: 'Cancelled',
};

export const PRIORITY_LABELS = ['Low', 'Normal', 'High', 'Urgent'] as const;

export function priorityLabel(priority: number): string {
  return PRIORITY_LABELS[priority] ?? String(priority);
}

const statusStyles: Record<TaskStatus, string> = {
  todo: 'bg-slate-100 text-slate-800',
  in_progress: 'bg-sky-100 text-sky-900',
  done: 'bg-emerald-100 text-emerald-900',
  cancelled: 'bg-slate-200 text-slate-600 line-through',
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${statusStyles[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}

const priorityStyles = [
  'text-slate-500',
  'text-slate-700',
  'text-amber-800 font-medium',
  'text-red-700 font-semibold',
];

export function PriorityText({ priority }: { priority: number }) {
  return (
    <span className={`text-xs ${priorityStyles[priority] ?? ''}`}>{priorityLabel(priority)}</span>
  );
}

/** A due date (`YYYY-MM-DD`) as the user's locale shows dates, read as a calendar day. */
export function formatDueDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1).toLocaleDateString();
}
