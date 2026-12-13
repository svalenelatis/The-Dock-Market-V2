import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'

export default [
  { ignores: ['dist/', 'node_modules/'] },
  js.configs.recommended,
  react.configs.flat.recommended,
  react.configs.flat['jsx-runtime'],
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: { globals: { ...globals.browser } },
    settings: { react: { version: 'detect' } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
      'react/prop-types': 'off', // plain JavaScript: props are described with JSDoc instead
      'react/no-unescaped-entities': ['error', { forbid: ['>', '}'] }], // apostrophes in text are fine
      // The classic hooks rules. The plugin's other rules are for the React Compiler, which this project doesn't use.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // Tests and config run in Node through Vitest
    files: ['**/*.test.{js,jsx}', '*.config.js'],
    languageOptions: { globals: { ...globals.node, ...globals.vitest } },
  },
]
