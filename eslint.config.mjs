import next from 'eslint-config-next'

const eslintConfig = [
  {
    ignores: ['.next/**', 'node_modules/**', 'test-results/**', 'playwright-report/**', 'blob-report/**'],
  },
  ...next,
]

export default eslintConfig
