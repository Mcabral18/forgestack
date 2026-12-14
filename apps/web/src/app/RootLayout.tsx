import { hasAdminAccess } from '@forgestack/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { logout, sessionQuery } from '../features/auth/api';
import { NotificationsMenu } from '../features/notifications/NotificationsMenu';

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${
    isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'
  }`;

function SessionNav() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data: user, isPending } = useQuery(sessionQuery());
  const signOut = useMutation({
    mutationFn: () => logout(queryClient),
    onSettled: () => navigate('/login', { replace: true }),
  });

  // Reserve the space while the session loads, to avoid a flash of the wrong links.
  if (isPending) return <span className="ml-auto h-8 w-32" aria-hidden="true" />;

  if (!user) {
    return (
      <div className="ml-auto flex gap-2">
        <NavLink to="/login" className={navLinkClass}>
          Sign in
        </NavLink>
        <NavLink to="/register" className={navLinkClass}>
          Create account
        </NavLink>
      </div>
    );
  }

  return (
    <div className="ml-auto flex items-center gap-2">
      <NavLink to="/dashboard" className={navLinkClass}>
        Dashboard
      </NavLink>
      <NavLink to="/projects" className={navLinkClass}>
        Projects
      </NavLink>
      {hasAdminAccess(user.role) ? (
        <NavLink to="/admin" className={navLinkClass}>
          Admin
        </NavLink>
      ) : null}
      <NotificationsMenu />
      <NavLink to="/account" className={navLinkClass}>
        {user.displayName}
      </NavLink>
      <button
        type="button"
        disabled={signOut.isPending}
        onClick={() => {
          signOut.mutate();
        }}
        className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
      >
        Sign out
      </button>
    </div>
  );
}

export function RootLayout() {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-slate-200 bg-white">
        <nav aria-label="Main" className="mx-auto flex max-w-5xl items-center gap-2 px-4 py-3">
          <span className="mr-4 font-semibold tracking-tight">ForgeStack</span>
          <NavLink to="/" end className={navLinkClass}>
            Home
          </NavLink>
          <NavLink to="/status" className={navLinkClass}>
            Status
          </NavLink>
          <SessionNav />
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
