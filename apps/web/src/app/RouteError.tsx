import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { buttonClass } from '../components/ui/styles';
import { LogoMark } from './Logo';

export function RouteError() {
  const error = useRouteError();
  return <ErrorScreen status={isRouteErrorResponse(error) ? error.status : null} />;
}

/** The catch-all route: any URL no route matches. */
export function NotFoundPage() {
  return <ErrorScreen status={404} />;
}

function ErrorScreen({ status }: { status: number | null }) {
  const notFound = status === 404;
  const forbidden = status === 403;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 text-center">
      <LogoMark className="mb-6 size-10" />
      {status ? <p className="font-mono text-xs text-fg-subtle">Error {status}</p> : null}
      <h1 className="mt-2 text-xl font-semibold text-fg">
        {notFound ? 'Page not found' : forbidden ? 'No access' : 'Something went wrong'}
      </h1>
      <p className="mt-2 max-w-sm text-[13px] text-fg-muted">
        {notFound
          ? 'The page you are looking for does not exist or has moved.'
          : forbidden
            ? 'You do not have permission to view this page.'
            : 'An unexpected error occurred. Please try again.'}
      </p>
      <div className="mt-6 flex gap-2">
        <Link to="/" className={buttonClass('primary', 'sm')}>
          Back to home
        </Link>
        {!notFound && !forbidden ? (
          <button
            type="button"
            onClick={() => {
              window.location.reload();
            }}
            className={buttonClass('secondary', 'sm')}
          >
            Reload
          </button>
        ) : null}
      </div>
    </main>
  );
}
