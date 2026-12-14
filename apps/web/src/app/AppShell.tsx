import { Menu as MenuIcon, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { Kbd } from '../components/ui/Kbd';
import { Dialog } from '../components/ui/Dialog';
import { IconButton } from '../components/ui/Button';
import { cn } from '../lib/cn';
import { readPref, writePref } from '../lib/storage-pref';
import { NotificationsMenu } from '../features/notifications/NotificationsMenu';
import { CommandPalette } from './CommandPalette';
import { Sidebar } from './Sidebar';
import { ThemeMenu } from './ThemeMenu';

const SIDEBAR_KEY = 'fs-sidebar';

/** The signed-in application frame: sidebar, top bar, command palette and the page. */
export function AppShell() {
  const [collapsed, setCollapsed] = useState(() => readPref(SIDEBAR_KEY) === 'collapsed');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const toggle = () => {
    setCollapsed((value) => {
      writePref(SIDEBAR_KEY, value ? 'expanded' : 'collapsed');
      return !value;
    });
  };

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 text-fg shadow-lg focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>

      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 border-r border-line bg-surface-2/60 transition-[width] duration-200 lg:block',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        <Sidebar collapsed={collapsed} onToggle={toggle} />
      </aside>

      <Dialog
        open={mobileOpen}
        onClose={() => {
          setMobileOpen(false);
        }}
        title="Navigation"
        variant="drawer"
        side="left"
      >
        <div className="-mx-5 -mb-4 h-full">
          <Sidebar
            onNavigate={() => {
              setMobileOpen(false);
            }}
          />
        </div>
      </Dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-canvas/85 px-3 backdrop-blur sm:px-5">
          <IconButton
            label="Open navigation"
            className="lg:hidden"
            onClick={() => {
              setMobileOpen(true);
            }}
          >
            <MenuIcon className="size-4" />
          </IconButton>
          <button
            type="button"
            onClick={() => {
              setPaletteOpen(true);
            }}
            className="flex h-8 w-full max-w-xs items-center gap-2 rounded-md border border-line bg-surface px-2.5 text-[13px] text-fg-subtle shadow-xs transition-colors hover:border-line-strong hover:text-fg-muted"
          >
            <Search aria-hidden="true" className="size-3.5" />
            <span className="flex-1 text-left">Search or jump to…</span>
            <span className="hidden items-center gap-0.5 sm:flex">
              <Kbd>Ctrl</Kbd>
              <Kbd>K</Kbd>
            </span>
          </button>
          <div className="ml-auto flex items-center gap-1">
            <NotificationsMenu />
            <ThemeMenu />
          </div>
        </header>

        <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
          {/* Keyed by path: each page fades in once, without animating every re-render. */}
          <div
            key={location.pathname}
            className="mx-auto w-full max-w-6xl animate-fade-in px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
          >
            <Outlet />
          </div>
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => {
          setPaletteOpen(false);
        }}
      />
    </div>
  );
}
