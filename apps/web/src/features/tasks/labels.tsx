import type { TaskStatus } from '@forgestack/shared';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { cn } from '../../lib/cn';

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

const statusTones: Record<TaskStatus, BadgeTone> = {
  todo: 'neutral',
  in_progress: 'info',
  done: 'success',
  cancelled: 'neutral',
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <Badge
      tone={statusTones[status]}
      dot
      className={status === 'cancelled' ? 'line-through' : undefined}
    >
      {STATUS_LABELS[status]}
    </Badge>
  );
}

const priorityStyles = [
  'text-fg-subtle',
  'text-fg-muted',
  'text-warning font-medium',
  'text-danger font-semibold',
];

const BAR_HEIGHTS = ['h-1', 'h-1.5', 'h-2', 'h-3'];

/** Priority as text plus a bar glyph (never colour alone). */
export function PriorityText({ priority }: { priority: number }) {
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs', priorityStyles[priority])}>
      <span aria-hidden="true" className="inline-flex h-3 items-end gap-px">
        {[0, 1, 2, 3].map((level) => (
          <span
            key={level}
            className={cn(
              'w-[3px] rounded-[1px]',
              BAR_HEIGHTS[level],
              level <= priority ? 'bg-current' : 'bg-line-strong',
            )}
          />
        ))}
      </span>
      {priorityLabel(priority)}
    </span>
  );
}

/** A due date (`YYYY-MM-DD`) as the user's locale shows dates, read as a calendar day. */
export function formatDueDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1).toLocaleDateString();
}
