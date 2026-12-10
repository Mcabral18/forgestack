import { useQuery } from '@tanstack/react-query';
import { sessionQuery } from './api';
import { ChangePasswordForm } from './ChangePasswordForm';
import { SessionsList } from './SessionsList';

export function AccountPage() {
  const { data: user } = useQuery(sessionQuery());

  return (
    <div className="space-y-10">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Your account</h1>
        {user ? (
          <p className="text-slate-600">
            {user.displayName} · {user.email}
          </p>
        ) : null}
      </header>
      <ChangePasswordForm />
      <SessionsList />
    </div>
  );
}
