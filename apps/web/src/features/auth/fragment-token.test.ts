import { describe, expect, it } from 'vitest';
import { parseFragmentToken } from './fragment-token';

const TOKEN = 'A'.repeat(43);

describe('parseFragmentToken', () => {
  it('reads a well-formed token', () => {
    expect(parseFragmentToken(`#token=${TOKEN}`)).toBe(TOKEN);
  });

  it.each(['', '#', '#token=short', `#token=${TOKEN}!`, `#other=${TOKEN}`])(
    'rejects %j',
    (hash) => {
      expect(parseFragmentToken(hash)).toBeNull();
    },
  );
});
