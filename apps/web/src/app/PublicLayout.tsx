import { useQuery } from '@tanstack/react-query';
import { Link, NavLink, Outlet } from 'react-router';
import { buttonClass } from '../components/ui/styles';
import { cn } from '../lib/cn';
import { sessionQuery } from '../features/auth/api';
import { Logo } from './Logo';
import { ThemeMenu } from './ThemeMenu';

/** Frame for the landing page, the status page and the sign-in flows. */
export function PublicLayout() {
  const { data: user, isPending } = useQuery(sessionQuery());

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line bg-canvas/85 backdrop-blur">
        <nav
          aria-label="Main"
          className="mx-auto flex h-14 w-full max-w-6xl items-center gap-2 px-4 sm:px-6"
        >
          <Link to="/" className="mr-3 rounded-md p-1" aria-label="ForgeStack home">
            <Logo />
          </Link>
          <NavLink
            to="/status"
            className={({ isActive }) =>
              cn(
                'rounded-md px-2.5 py-1.5 text-[13px] font-medium',
                isActive ? 'text-fg' : 'text-fg-muted hover:text-fg',
              )
            }
          >
            Status
          </NavLink>
          <div className="ml-auto flex items-center gap-1.5">
            <ThemeMenu />
            {isPending ? (
              <span className="h-8 w-40" aria-hidden="true" />
            ) : user ? (
              <Link to="/dashboard" className={buttonClass('primary', 'sm')}>
                Open dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" className={buttonClass('ghost', 'sm')}>
                  Sign in
                </Link>
                <Link to="/register" className={buttonClass('primary', 'sm')}>
                  Create account
                </Link>
              </>
            )}
          </div>
        </nav>
      </header>
      <main id="main" className="flex flex-1 flex-col">
        <Outlet />
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-fg-subtle sm:px-6">
          <span>ForgeStack</span>
          <Link to="/status" className="hover:text-fg-muted">
            System status
          </Link>
        </div>
      </footer>
    </div>
  );
}
