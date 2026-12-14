/**
 * UI preferences (theme, sidebar) in localStorage. Never credentials: tokens stay in HttpOnly
 * cookies and memory (STACK.md §17). Storage may be blocked; every call falls back quietly.
 */
export function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not persisted: the preference still applies to this tab.
  }
}
