import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/** The dashboard shell owns the page's one main landmark; a nested one hides the page structure from screen readers. */
const LANDMARK_OWNERS = [
  'app/[locale]/continuity-assessment/results/[id]/layout.tsx',
  'app/[locale]/continuity-assessment/start/layout.tsx',
  // Shown in place of the shell, never inside it: the dashboard has its own error page, without a landmark.
  'app/[locale]/error.tsx',
  'app/[locale]/not-found.tsx',
  'app/global-error.tsx',
  'app/[locale]/governance-entropy-workbook/layout.tsx',
  'app/[locale]/organizational-continuity-risk/layout.tsx',
  'app/[locale]/page.tsx',
  'app/invite/accept/page.tsx',
  'app/magic-link/verify/page.tsx',
  'components/dashboard/operational-shell.tsx',
]

describe('main landmark ownership', () => {
  it('is declared only by standalone pages and layouts, never inside the dashboard shell', () => {
    const root = path.resolve(import.meta.dirname, '../../..')
    const files = execFileSync('git', ['grep', '-lE', '<main([ >]|$)|role="main"', '--', '*.tsx'], { cwd: root, encoding: 'utf8' })
      .trim().split('\n').filter(file => !file.includes('test'))
    expect(files.sort()).toEqual([...LANDMARK_OWNERS].sort())
  })
})
