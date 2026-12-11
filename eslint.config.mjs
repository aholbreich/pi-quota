// Type-aware async safety and complexity limits, as in pi-tl and tl-sdk. Formatting is not linted.
import sonarjs from 'eslint-plugin-sonarjs';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([{
  files: ['src/**/*.ts'],
  extends: [tseslint.configs.base, sonarjs.configs.recommended],
  languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
  linterOptions: { reportUnusedDisableDirectives: 'error' },
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
    '@typescript-eslint/require-await': 'error',
    '@typescript-eslint/return-await': ['error', 'in-try-catch'],
    'complexity': ['error', 10],
    'sonarjs/cognitive-complexity': ['error', 10],
    'max-depth': ['error', 3],
    'max-lines-per-function': ['error', { max: 30, skipBlankLines: true, skipComments: true }],
    'max-lines': ['error', { max: 200, skipBlankLines: true, skipComments: true }],
    'max-params': ['error', 5],
    'sonarjs/regex-complexity': ['error', { threshold: 30 }],
    // Provider requests go through the shared helper: bearer auth, no redirects, timeout, no reply on error.
    'no-restricted-globals': ['error', { name: 'fetch', message: 'Use getQuotaJson from providers/shared/http.ts.' }],
  },
}, {
  files: ['src/providers/shared/http.ts'],
  rules: { 'no-restricted-globals': 'off' },
}]);
