import { hasAdminAccess, type SessionUser } from '@forgestack/shared';
import {
  FolderKanban,
  LayoutDashboard,
  Settings,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';

export type NavItem = { label: string; to: string; icon: LucideIcon; end?: boolean };

/** The app's main sections. Admin appears only for admins (UX only; the API checks too). */
export function mainNav(user: SessionUser | null | undefined): NavItem[] {
  return [
    { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
    { label: 'Projects', to: '/projects', icon: FolderKanban },
    { label: 'Settings', to: '/account', icon: Settings },
    ...(user && hasAdminAccess(user.role)
      ? [{ label: 'Admin', to: '/admin', icon: ShieldCheck }]
      : []),
  ];
}
