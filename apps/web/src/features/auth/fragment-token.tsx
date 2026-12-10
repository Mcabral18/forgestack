import { emailTokenSchema } from '@forgestack/shared';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

/** Reads `#token=…` from an email link. */
export function parseFragmentToken(hash: string): string | null {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return value && emailTokenSchema.safeParse(value).success ? value : null;
}

/**
 * Takes the token from the URL fragment once, then removes it from the address bar and history
 * (docs/SECURITY.md → Attack surface): it then cannot leak through screenshots, history sync or
 * a later `Referer`.
 */
export function useFragmentToken(): string | null {
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => parseFragmentToken(location.hash));

  useEffect(() => {
    if (location.hash) {
      void navigate({ pathname: location.pathname, search: location.search }, { replace: true });
    }
  }, [location.hash, location.pathname, location.search, navigate]);

  return token;
}

/** Tells the browser not to send this page's URL as `Referer` (React hoists it into <head>). */
export function NoReferrer() {
  return <meta name="referrer" content="no-referrer" />;
}
