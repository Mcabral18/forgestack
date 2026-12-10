import { USER_ROLES as SHARED_USER_ROLES } from '@forgestack/shared';
import { describe, expect, it } from 'vitest';
import { USER_ROLES } from '../../src/infrastructure/database/schema/index.js';

describe('global roles', () => {
  it('keeps the database CHECK values in sync with the shared contract', () => {
    expect(USER_ROLES).toEqual(SHARED_USER_ROLES);
  });
});
