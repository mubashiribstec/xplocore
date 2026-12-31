import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'uploads/**'] },
  js.configs.recommended,
  {
    // Backend: plain CommonJS on Node.
    files: ['server/**/*.js', 'generate_license.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }] }
  },
  {
    files: ['tests/**/*.{js,mjs}', '*.config.{js,mjs,ts}'],
    // The e2e script also contains functions that run inside the browser page.
    languageOptions: { sourceType: 'module', globals: { ...globals.node, ...globals.browser } }
  },
  {
    // Runs in the browser before the bundle.
    files: ['public/**/*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
    rules: { 'no-unused-vars': ['error', { caughtErrors: 'none' }] }
  },
  {
    // Frontend: TypeScript + React.
    files: ['src/**/*.{ts,tsx}', 'tests/src/**/*.ts'],
    extends: [...tseslint.configs.recommended],
    plugins: { 'react-hooks': reactHooks },
    languageOptions: { globals: globals.browser },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // The codebase predates strict typing; `any` is tolerated at API boundaries.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }]
    }
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/lib/dates.ts'],
    rules: { 'no-restricted-syntax': ['error', { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "Use now() or todayYmd() of lib/dates.ts: they follow the organisation's clock, not the one of the device." }] }
  }
);
