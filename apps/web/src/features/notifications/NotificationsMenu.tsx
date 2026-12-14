import type { Notification } from '@forgestack/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Bell, BellOff, CheckCheck } from 'lucide-react';
import { ErrorAlert } from '../../components/Alert';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { cn } from '../../lib/cn';
import { LoadMoreButton } from '../../components/LoadMoreButton';
import { queryKeys } from '../../lib/query-keys';
import { markAllRead, markRead, notificationsQuery, unreadCountQuery } from './api';

/** Plain text built from the snapshot names: rendered by React as text, never as HTML. */
export function describeNotification(notification: Notification): string {
  if (notification.type === 'task.assigned') {
    const { actorName, taskTitle, projectName } = notification.data;
    return `${actorName} assigned you "${taskTitle}" in ${projectName}`;
  }
  const { actorName, projectName, role } = notification.data;
  return `${actorName} added you to ${projectName} as ${role}`;
}

export function linkOf(notification: Notification): string {
  return notification.type === 'task.assigned'
    ? `/tasks/${notification.data.taskId}`
    : `/projects/${notification.data.projectId}`;
}

function badgeText(count: number, capped: boolean): string {
  return capped || count > 99 ? '99+' : String(count);
}

function NotificationsPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const list = useInfiniteQuery(notificationsQuery());

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all() });
  const readOne = useMutation({ mutationFn: markRead, onSettled: refresh });
  const readAll = useMutation({ mutationFn: markAllRead, onSettled: refresh });

  function open(notification: Notification) {
    if (notification.readAt === null) readOne.mutate(notification.id);
    onClose();
    void navigate(linkOf(notification));
  }

  const items = list.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <div
      id={id}
      role="region"
      aria-label="Notifications"
      className="absolute right-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-1.5rem)] origin-top-right animate-pop-in overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-fg">Notifications</h2>
        <button
          type="button"
          disabled={readAll.isPending || !items.some((n) => n.readAt === null)}
          onClick={() => {
            readAll.mutate();
          }}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-accent-text hover:bg-accent-soft disabled:pointer-events-none disabled:text-fg-subtle"
        >
          <CheckCheck aria-hidden="true" className="size-3.5" />
          Mark all as read
        </button>
      </div>
      {(readAll.error ?? readOne.error) ? (
        <div className="px-3 pt-3">
          <ErrorAlert error={readAll.error ?? readOne.error} />
        </div>
      ) : null}
      {list.isPending ? (
        <div className="p-3">
          <SkeletonRows rows={3} label="Loading notifications" />
        </div>
      ) : list.isError ? (
        <div className="p-3">
          <ErrorAlert error={list.error} />
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <BellOff aria-hidden="true" className="size-5 text-fg-subtle" />
          <p className="text-[13px] text-fg-muted">No notifications yet.</p>
        </div>
      ) : (
        <ul className="max-h-96 divide-y divide-line overflow-y-auto">
          {items.map((notification) => {
            const unread = notification.readAt === null;
            return (
              <li key={notification.id}>
                <button
                  type="button"
                  onClick={() => {
                    open(notification);
                  }}
                  className={cn(
                    'relative flex w-full gap-3 px-4 py-3 text-left text-[13px] transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover',
                    unread ? 'font-medium text-fg' : 'text-fg-muted',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'mt-1.5 size-2 shrink-0 rounded-full',
                      unread ? 'bg-accent' : 'bg-transparent',
                    )}
                  />
                  <span className="min-w-0">
                    {unread ? <span className="sr-only">Unread: </span> : null}
                    <span className="break-words">{describeNotification(notification)}</span>
                    <span className="mt-0.5 block text-xs font-normal text-fg-subtle">
                      {new Date(notification.createdAt).toLocaleString()}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {list.hasNextPage ? (
        <div className="border-t border-line py-2">
          <LoadMoreButton
            hasNextPage={list.hasNextPage}
            isFetchingNextPage={list.isFetchingNextPage}
            onClick={() => {
              void list.fetchNextPage();
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Header bell: unread badge (polled), and a panel with the feed. */
export function NotificationsMenu() {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const unread = useQuery(unreadCountQuery());

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onClick = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const count = unread.data?.count ?? 0;
  const label =
    count > 0
      ? `Notifications, ${badgeText(count, unread.data?.capped ?? false)} unread`
      : 'Notifications';

  return (
    <div ref={container} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen((value) => !value);
        }}
        title="Notifications"
        className="relative inline-flex size-9 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg aria-expanded:bg-surface-hover aria-expanded:text-fg"
      >
        <Bell aria-hidden="true" className="size-[18px]" />
        {count > 0 ? (
          <span
            aria-hidden="true"
            className="absolute top-1 right-0.5 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] leading-4 font-semibold text-accent-fg ring-2 ring-surface tabular-nums"
          >
            {badgeText(count, unread.data?.capped ?? false)}
          </span>
        ) : null}
      </button>
      {open ? (
        <NotificationsPanel
          id={panelId}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
