import { useQuery } from '@tanstack/react-query';
import { ChevronsUpDown, LogOut, PanelLeftClose, PanelLeftOpen, Settings } from 'lucide-react';
import { NavLink } from 'react-router';
import { Avatar } from '../components/ui/Avatar';
import { Menu } from '../components/ui/Menu';
import { cn } from '../lib/cn';
import { sessionQuery } from '../features/auth/api';
import { Logo } from './Logo';
import { mainNav } from './nav';
import { useSignOut } from './use-sign-out';

/**
 * Primary navigation. Collapsed (desktop only) it shows icons with tooltips; the labels stay
 * the links' accessible names.
 */
export function Sidebar({
  collapsed = false,
  onToggle,
  onNavigate,
}: {
  collapsed?: boolean;
  onToggle?: () => void;
  onNavigate?: () => void;
}) {
  const { data: user } = useQuery(sessionQuery());
  const signOut = useSignOut();

  return (
    <div className="flex h-full flex-col">
      <div
        className={cn(
          'flex h-14 items-center px-3',
          collapsed ? 'justify-center' : 'justify-between',
        )}
      >
        <NavLink
          to="/dashboard"
          onClick={onNavigate}
          className="rounded-md p-1"
          aria-label="ForgeStack home"
        >
          <Logo collapsed={collapsed} />
        </NavLink>
      </div>

      <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
        {mainNav(user).map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              aria-label={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                cn(
                  'group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors',
                  collapsed && 'justify-center px-0',
                  isActive
                    ? 'bg-surface-hover text-fg'
                    : 'text-fg-muted hover:bg-surface-hover/70 hover:text-fg',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-1.5 -left-2 w-0.5 rounded-full bg-accent"
                    />
                  ) : null}
                  <Icon
                    aria-hidden="true"
                    className={cn('size-4 shrink-0', isActive && 'text-accent-text')}
                  />
                  {collapsed ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-full z-50 ml-3 hidden rounded-md bg-fg px-2 py-1 text-xs whitespace-nowrap text-canvas shadow-lg group-hover:block group-focus-visible:block"
                    >
                      {item.label}
                    </span>
                  ) : (
                    item.label
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="space-y-1 border-t border-line p-2">
        {onToggle ? (
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={cn(
              'flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] text-fg-muted hover:bg-surface-hover hover:text-fg',
              collapsed && 'justify-center px-0',
            )}
          >
            {collapsed ? (
              <PanelLeftOpen aria-hidden="true" className="size-4" />
            ) : (
              <>
                <PanelLeftClose aria-hidden="true" className="size-4" />
                Collapse
              </>
            )}
          </button>
        ) : null}
        {user ? (
          <Menu
            label="Account menu"
            side="top"
            align="start"
            triggerClassName={cn(
              'flex w-full items-center gap-2.5 rounded-md p-1.5 text-left hover:bg-surface-hover',
              collapsed && 'justify-center',
            )}
            trigger={
              <>
                <Avatar name={user.displayName} />
                {collapsed ? null : (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-fg">
                        {user.displayName}
                      </span>
                      <span className="block truncate text-xs text-fg-muted">{user.email}</span>
                    </span>
                    <ChevronsUpDown aria-hidden="true" className="size-3.5 text-fg-subtle" />
                  </>
                )}
              </>
            }
            items={[
              {
                kind: 'link',
                label: 'Settings',
                to: '/account',
                icon: <Settings className="size-4" />,
              },
              { kind: 'separator' },
              {
                label: 'Sign out',
                icon: <LogOut className="size-4" />,
                onSelect: signOut,
              },
            ]}
          />
        ) : null}
      </div>
    </div>
  );
}
