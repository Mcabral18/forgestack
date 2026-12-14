// @ts-check
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** A module may reach another module only through that module's public API (index.ts). */
const moduleBoundaryPattern = {
  group: [
    '../*/repository',
    '../*/repository.js',
    '../*/routes',
    '../*/routes.js',
    '../*/service',
    '../*/service.js',
    '../*/policies',
    '../*/policies.js',
    '../*/schemas',
    '../*/schemas.js',
  ],
  message: 'Import another module only through its public API (its index.ts).',
};

export default defineConfig(
  globalIgnores(['**/dist/**', '**/coverage/**', '**/node_modules/**', '**/migrations/**']),

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.js', 'vitest.config.ts'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'always'],
      'no-console': 'off',
    },
  },

  {
    // Plain JS config files are not type-checked.
    files: ['**/*.js', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // k6 load-test scripts run in k6's JavaScript runtime, not Node or a browser.
    files: ['perf/lib/**/*.js', 'perf/scenarios/**/*.js'],
    languageOptions: {
      globals: { __ENV: 'readonly', __VU: 'readonly', __ITER: 'readonly', open: 'readonly' },
    },
  },
  {
    files: ['perf/scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },

  // --- API (Node) -------------------------------------------------------------------------
  {
    files: ['apps/api/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    // Module boundaries (STACK.md §6.1): other modules are reachable only through index.ts,
    // and table definitions are used only by repositories.
    files: ['apps/api/src/modules/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            moduleBoundaryPattern,
            {
              group: ['**/infrastructure/database/schema/**'],
              message: 'Only repository.ts files may import table definitions.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/api/src/modules/**/repository.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            moduleBoundaryPattern,
            {
              group: [
                '**/infrastructure/database/schema/*',
                '!**/infrastructure/database/schema/index.js',
              ],
              message: 'Import tables from infrastructure/database/schema/index.js.',
            },
          ],
        },
      ],
    },
  },
  {
    // Infrastructure never depends on business modules.
    files: ['apps/api/src/infrastructure/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/modules/**'], message: 'Infrastructure must not import modules.' },
          ],
        },
      ],
    },
  },
  {
    // Config is read once: everything else receives a typed Config object.
    files: ['apps/api/src/**/*.ts'],
    ignores: ['apps/api/src/config/env.ts', 'apps/api/src/infrastructure/database/migrate.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: 'Read configuration via config/env.ts.' },
      ],
    },
  },

  // --- Shared package ----------------------------------------------------------------------
  {
    files: ['packages/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/apps/**', 'node:*'], message: 'shared must stay runtime-agnostic.' },
          ],
        },
      ],
    },
  },

  // --- Web (browser) -----------------------------------------------------------------------
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    ignores: ['apps/web/vite.config.ts'],
    ...reactHooks.configs.flat['recommended-latest'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      // Never store credentials or tokens in web storage (STACK.md §17).
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'Do not use web storage for auth state.' },
        { name: 'sessionStorage', message: 'Do not use web storage for auth state.' },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'localStorage', message: 'Do not use web storage.' },
        { object: 'window', property: 'sessionStorage', message: 'Do not use web storage.' },
        { object: 'globalThis', property: 'localStorage', message: 'Do not use web storage.' },
        { object: 'globalThis', property: 'sessionStorage', message: 'Do not use web storage.' },
        {
          object: 'document',
          property: 'cookie',
          message: 'The session cookie is HttpOnly; JavaScript never reads or writes cookies.',
        },
      ],
      // XSS hygiene (SECURITY.md): no raw HTML injection.
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML is forbidden (XSS).',
        },
      ],
    },
  },
  {
    // The one place allowed to touch localStorage: UI preferences (theme, sidebar), never
    // credentials. Reviewed in docs/SECURITY.md → Frontend storage.
    files: ['apps/web/src/lib/storage-pref.ts'],
    rules: { 'no-restricted-properties': 'off' },
  },
  {
    files: ['apps/web/public/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['apps/web/vite.config.ts'],
    languageOptions: { globals: globals.node },
  },

  // --- Tests -------------------------------------------------------------------------------
  {
    files: ['**/*.test.ts', '**/*.test.tsx', 'apps/api/test/**/*.ts'],
    rules: {
      'no-restricted-properties': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
);
