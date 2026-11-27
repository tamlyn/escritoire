import { describe, expect, it } from 'vitest'
import { resolvePath } from './files'

describe('resolvePath', () => {
  it.each([
    ['docs', 'plan.md', 'docs/plan.md'],
    ['docs', './shots/a.png', 'docs/shots/a.png'],
    ['docs/plans', '../README.md', 'docs/README.md'],
    ['', 'README.md', 'README.md'],
    ['docs', '../../outside.md', '../outside.md'],
    ['docs', '/etc/hosts', '/etc/hosts'],
    ['docs', '~/notes.md', '~/notes.md'],
  ])('resolves %s + %s to %s', (directory, path, resolved) => {
    expect(resolvePath(directory, path)).toBe(resolved)
  })
})
