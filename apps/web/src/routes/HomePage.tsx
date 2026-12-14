import { Bell, FolderKanban, KanbanSquare, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { buttonClass } from '../components/ui/styles';

const FEATURES = [
  {
    icon: FolderKanban,
    title: 'Projects with real roles',
    text: 'Owners, admins, members and viewers. Every request is checked on the server.',
  },
  {
    icon: KanbanSquare,
    title: 'Tasks as a list or a board',
    text: 'Filter by status, assignee, priority and due date, search, and drag cards between columns.',
  },
  {
    icon: Bell,
    title: 'Notifications that matter',
    text: 'Hear when you are assigned a task or added to a project, and see what is overdue.',
  },
  {
    icon: ShieldCheck,
    title: 'Secure by default',
    text: 'HttpOnly sessions, CSRF protection, rate limits, step-up for sensitive actions and an audit log.',
  },
];

export function HomePage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
      <section className="py-16 sm:py-24">
        <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-fg-muted">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
          Projects and tasks for focused teams
        </p>
        <h1 className="max-w-2xl text-3xl font-semibold tracking-tight text-balance text-fg sm:text-5xl">
          Plan, assign and ship work without the noise.
        </h1>
        <p className="mt-4 max-w-xl text-base text-fg-muted">
          ForgeStack keeps your projects, members and tasks in one fast, keyboard-friendly place.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/register" className={buttonClass('primary')}>
            Create your account
          </Link>
          <Link to="/login" className={buttonClass('secondary')}>
            Sign in
          </Link>
        </div>
      </section>

      <section
        aria-label="Features"
        className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4"
      >
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title} className="bg-surface p-5">
            <Icon aria-hidden="true" className="size-5 text-accent-text" />
            <h2 className="mt-3 text-sm font-semibold text-fg">{title}</h2>
            <p className="mt-1 text-[13px] text-fg-muted">{text}</p>
          </div>
        ))}
      </section>
      <div className="h-16" />
    </div>
  );
}
