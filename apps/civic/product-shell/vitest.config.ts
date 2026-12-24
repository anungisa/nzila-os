import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, '.'),
      '@nzila/sage-core': resolve(__dirname, '../../../packages/sage-core/src/index.ts'),
    },
  },
  test: {
    name: 'civic-product-shell',
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
