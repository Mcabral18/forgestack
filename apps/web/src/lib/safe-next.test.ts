import { describe, expect, it } from 'vitest';
import { safeNextPath } from './safe-next';

describe('safeNextPath', () => {
  it.each([
    ['/account', '/account'],
    ['/projects/1?tab=tasks#top', '/projects/1?tab=tasks#top'],
    ['/a/../account', '/account'],
  ])('keeps the relative path %s', (next, expected) => {
    expect(safeNextPath(next)).toBe(expected);
  });

  it.each([
    null,
    undefined,
    '',
    'account',
    'https://evil.example/',
    'javascript:alert(1)',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
  ])('falls back for %j', (next) => {
    expect(safeNextPath(next, '/home')).toBe('/home');
  });
});
