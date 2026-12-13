const js = require('@eslint/js')
const globals = require('globals')

module.exports = [
  { ignores: ['node_modules/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: {
      // `_name` marks an argument that has to be there, like Express's `next`
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
    },
  },
  {
    // Vitest reads tests and its config as ES modules
    files: ['**/*.test.js', 'vitest.config.js'],
    languageOptions: { sourceType: 'module' },
  },
]
