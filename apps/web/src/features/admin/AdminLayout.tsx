import { NavLink, Outlet } from 'react-router';

const tabClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${
    isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-200'
  }`;

export function AdminLayout() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
        <nav aria-label="Admin" className="flex gap-1">
          <NavLink to="/admin/users" className={tabClass}>
            Users
          </NavLink>
          <NavLink to="/admin/audit-logs" className={tabClass}>
            Audit log
          </NavLink>
        </nav>
      </div>
      <Outlet />
    </div>
  );
}
