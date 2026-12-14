import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CornerDownLeft, FolderOpen, LogOut, Monitor, Moon, Plus, Search, Sun } from 'lucide-react';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Dialog } from '../components/ui/Dialog';
import { Kbd } from '../components/ui/Kbd';
import { cn } from '../lib/cn';
import { useTheme } from '../lib/theme';
import { sessionQuery } from '../features/auth/api';
import { projectsQuery } from '../features/projects/api';
import { mainNav } from './nav';
import { useSignOut } from './use-sign-out';

type Command = { id: string; label: string; group: string; icon: ReactNode; run: () => void };

/**
 * Ctrl/⌘+K: jump to a page or a project, or run an action. Searches only what the app already
 * has (sections, actions and your active projects); there is no server-side global search.
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <PaletteBody onClose={onClose} /> : null;
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const signOut = useSignOut();
  const { setPreference } = useTheme();
  const { data: user } = useQuery(sessionQuery());
  const projects = useInfiniteQuery(projectsQuery('active'));
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => {
      void navigate(to);
    };
    const nav = mainNav(user).map((item) => {
      const Icon = item.icon;
      return {
        id: `nav-${item.to}`,
        label: item.label,
        group: 'Go to',
        icon: <Icon className="size-4" />,
        run: go(item.to),
      };
    });
    const projectItems = (projects.data?.pages.flatMap((page) => page.data) ?? []).map((p) => ({
      id: `project-${p.id}`,
      label: p.name,
      group: 'Projects',
      icon: <FolderOpen className="size-4" />,
      run: go(`/projects/${p.id}`),
    }));
    return [
      ...nav,
      {
        id: 'new-project',
        label: 'Create project',
        group: 'Actions',
        icon: <Plus className="size-4" />,
        run: go('/projects?new=1'),
      },
      ...projectItems,
      {
        id: 'theme-light',
        label: 'Use light theme',
        group: 'Preferences',
        icon: <Sun className="size-4" />,
        run: () => {
          setPreference('light');
        },
      },
      {
        id: 'theme-dark',
        label: 'Use dark theme',
        group: 'Preferences',
        icon: <Moon className="size-4" />,
        run: () => {
          setPreference('dark');
        },
      },
      {
        id: 'theme-system',
        label: 'Use system theme',
        group: 'Preferences',
        icon: <Monitor className="size-4" />,
        run: () => {
          setPreference('system');
        },
      },
      {
        id: 'sign-out',
        label: 'Sign out',
        group: 'Account',
        icon: <LogOut className="size-4" />,
        run: signOut,
      },
    ];
  }, [navigate, user, projects.data, setPreference, signOut]);

  const needle = query.trim().toLowerCase();
  const results = needle
    ? commands.filter((c) => c.label.toLowerCase().includes(needle))
    : commands;
  const current = Math.min(active, Math.max(results.length - 1, 0));

  function run(command: Command | undefined) {
    if (!command) return;
    onClose();
    command.run();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + results.length) % Math.max(results.length, 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(results[current]);
    }
  }

  let lastGroup = '';
  return (
    <Dialog open onClose={onClose} title="Command menu" size="md">
      <div className="-mx-5 -mb-4">
        <div className="flex items-center gap-2 border-y border-line px-4">
          <Search aria-hidden="true" className="size-4 text-fg-subtle" />
          <input
            data-autofocus
            role="combobox"
            aria-label="Search commands"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={
              results[current] ? `${listId}-${results[current].id}` : undefined
            }
            aria-autocomplete="list"
            placeholder="Type a command or a project name…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="h-11 flex-1 bg-transparent text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
          />
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label="Commands"
          className="max-h-80 overflow-y-auto p-2"
        >
          {results.length === 0 ? (
            <li className="px-3 py-6 text-center text-[13px] text-fg-muted">
              No matching commands.
            </li>
          ) : null}
          {results.map((command, index) => {
            const header = command.group !== lastGroup ? command.group : null;
            lastGroup = command.group;
            return (
              <li key={command.id} role="presentation">
                {header ? (
                  <div
                    role="presentation"
                    className="px-2 pt-2 pb-1 text-[11px] font-medium tracking-wide text-fg-subtle uppercase"
                  >
                    {header}
                  </div>
                ) : null}
                <div
                  id={`${listId}-${command.id}`}
                  role="option"
                  aria-selected={index === current}
                  onMouseMove={() => {
                    setActive(index);
                  }}
                  onClick={() => {
                    run(command);
                  }}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-[13px] text-fg',
                    index === current && 'bg-surface-hover',
                  )}
                >
                  <span aria-hidden="true" className="text-fg-muted">
                    {command.icon}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{command.label}</span>
                  {index === current ? (
                    <CornerDownLeft aria-hidden="true" className="size-3.5 text-fg-subtle" />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-3 border-t border-line bg-surface-2 px-4 py-2 text-xs text-fg-muted sm:rounded-b-xl">
          <span className="flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> to move
          </span>
          <span className="flex items-center gap-1">
            <Kbd>Enter</Kbd> to open
          </span>
          <span className="flex items-center gap-1">
            <Kbd>Esc</Kbd> to close
          </span>
        </div>
      </div>
    </Dialog>
  );
}
