import js from '@eslint/js';
import ts from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import globals from 'globals';

export default [
  js.configs.recommended,
  {
    files: ['server.js', 'server/**/*.js', 'scripts/**/*.mjs', 'eslint.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['tests/**/*.mjs'],
    // Playwright callbacks run in the game tab with the QA build's debug hooks.
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
        __coop: 'readonly',
        __fireEvent: 'readonly',
        __dive: 'readonly',
        __link: 'readonly',
        __renderer: 'readonly',
        __trace: 'readonly',
        uiState: 'readonly',
        world: 'readonly',
      },
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.ts', 'vite.config.ts'],
    languageOptions: { parser: tsParser },
    plugins: { '@typescript-eslint': ts },
    rules: {
      ...ts.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-undef': 'off', // TypeScript checks references in the client.
    },
  },
];
