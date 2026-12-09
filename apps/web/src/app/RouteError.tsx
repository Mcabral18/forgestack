import { isRouteErrorResponse, Link, useRouteError } from 'react-router';

export function RouteError() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;

  return (
    <main className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="text-2xl font-semibold">
        {notFound ? 'Page not found' : 'Something went wrong'}
      </h1>
      <p className="mt-2 text-slate-600">
        {notFound ? 'The page you are looking for does not exist.' : 'Please try again.'}
      </p>
      <Link to="/" className="mt-6 inline-block text-sm font-medium underline">
        Back to home
      </Link>
    </main>
  );
}
