import type { ProjectRole } from '@forgestack/shared';
import { Badge, type BadgeTone } from '../../components/ui/Badge';

const tones: Record<ProjectRole, BadgeTone> = {
  owner: 'accent',
  admin: 'info',
  member: 'neutral',
  viewer: 'neutral',
};

export function RoleBadge({ role }: { role: ProjectRole }) {
  return <Badge tone={tones[role]}>{role}</Badge>;
}
