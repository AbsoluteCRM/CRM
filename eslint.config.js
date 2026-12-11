// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from 'eslint-plugin-storybook'
import unicorn from 'eslint-plugin-unicorn'

//  @ts-check

import { tanstackConfig } from '@tanstack/eslint-config'

export default [
  ...tanstackConfig,
  {
    rules: {
      'import/no-cycle': 'off',
      'import/order': 'off',
      'sort-imports': 'off',
      '@typescript-eslint/array-type': 'off',
      '@typescript-eslint/require-await': 'off',
      'pnpm/json-enforce-catalog': 'off',
    },
  },
  {
    ignores: [
      'eslint.config.js',
      'prettier.config.js',
      '.claude/worktrees/**',
      'supabase/functions/**',
      '.output/**',
      'src/types/database.ts',
    ],
  },
  {
    // Service-role clients bypass RLS, so only trusted server code may use them (ADR 0009).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/server/trusted/**', 'src/**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/supabase-admin',
                '**/supabase-admin.*',
                '**/supabase-admin?*',
              ],
              message: 'Service-role clients belong in src/server/trusted/.',
            },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          property: 'SUPABASE_SERVICE_ROLE_KEY',
          message: 'Only src/server/trusted/supabase-admin.ts reads this key.',
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/supabase-admin/]',
          message: 'Service-role clients belong in src/server/trusted/.',
        },
      ],
    },
  },
  ...storybook.configs['flat/recommended'],
  {
    files: ['**/*.js'],
    plugins: {
      unicorn,
    },
    extends: ['unicorn/recommended'],
    rules: {
      'unicorn/prefer-module': 'warn',
    },
  },
]
