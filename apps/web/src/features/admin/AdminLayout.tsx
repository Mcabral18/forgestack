import { ScrollText, Users } from 'lucide-react';
import { Outlet, useLocation } from 'react-router';
import { PageHeader } from '../../components/ui/PageHeader';
import { TabLinks } from '../../components/ui/Tabs';

export function AdminLayout() {
  const { pathname } = useLocation();
  return (
    <div>
      <PageHeader
        title="Admin"
        description="Accounts and the audit trail. Read-only; each listing here is itself recorded in the audit log."
      />
      <div className="mb-6">
        <TabLinks
          label="Admin"
          tabs={[
            {
              label: 'Users',
              to: '/admin/users',
              active: pathname.startsWith('/admin/users'),
              icon: <Users aria-hidden="true" className="size-4" />,
            },
            {
              label: 'Audit log',
              to: '/admin/audit-logs',
              active: pathname.startsWith('/admin/audit-logs'),
              icon: <ScrollText aria-hidden="true" className="size-4" />,
            },
          ]}
        />
      </div>
      <Outlet />
    </div>
  );
}
