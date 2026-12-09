import { Link } from 'react-router';

export function HomePage() {
  return (
    <section className="space-y-3">
      <h1 className="text-3xl font-semibold tracking-tight">ForgeStack</h1>
      <p className="max-w-prose text-slate-600">
        Phase 1 foundation: React, Vite, Tailwind CSS, TanStack Query and React Router talking to a
        Fastify API over the same origin.
      </p>
      <Link to="/status" className="inline-block text-sm font-medium underline">
        Check the API status →
      </Link>
    </section>
  );
}
