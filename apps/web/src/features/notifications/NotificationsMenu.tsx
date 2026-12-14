import type { Notification } from '@forgestack/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert, ErrorAlert } from '../../components/Alert';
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

function linkOf(notification: Notification): string {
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
      className="absolute right-0 z-10 mt-2 w-80 max-w-[90vw] space-y-2 rounded-lg border border-slate-200 bg-white p-3 shadow-lg"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Notifications</h2>
        <button
          type="button"
          disabled={readAll.isPending || !items.some((n) => n.readAt === null)}
          onClick={() => {
            readAll.mutate();
          }}
          className="text-xs font-medium underline disabled:opacity-50 disabled:no-underline"
        >
          Mark all as read
        </button>
      </div>
      {(readAll.error ?? readOne.error) ? (
        <ErrorAlert error={readAll.error ?? readOne.error} />
      ) : null}
      {list.isPending ? (
        <div aria-busy="true" className="h-16 animate-pulse rounded bg-slate-200" />
      ) : list.isError ? (
        <ErrorAlert error={list.error} />
      ) : items.length === 0 ? (
        <Alert tone="info">
          <p>No notifications yet.</p>
        </Alert>
      ) : (
        <ul className="max-h-96 space-y-1 overflow-y-auto">
          {items.map((notification) => {
            const unread = notification.readAt === null;
            return (
              <li key={notification.id}>
                <button
                  type="button"
                  onClick={() => {
                    open(notification);
                  }}
                  className={`w-full rounded-md p-2 text-left text-sm hover:bg-slate-100 ${
                    unread ? 'bg-sky-50 font-medium' : 'text-slate-600'
                  }`}
                >
                  {unread ? <span className="sr-only">Unread: </span> : null}
                  <span className="break-words">{describeNotification(notification)}</span>
                  <span className="block text-xs font-normal text-slate-500">
                    {new Date(notification.createdAt).toLocaleString()}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <LoadMoreButton
        hasNextPage={list.hasNextPage}
        isFetchingNextPage={list.isFetchingNextPage}
        onClick={() => {
          void list.fetchNextPage();
        }}
      />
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
        className="relative rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-200"
      >
        <span aria-hidden="true">🔔</span>
        {count > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-1 -right-1 rounded-full bg-red-600 px-1.5 text-xs text-white"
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
