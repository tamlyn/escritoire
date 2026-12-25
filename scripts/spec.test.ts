import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

const root = join(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

type Entry = { heading: string; fields: Record<string, string> }

/** Entries sit under `##` sections after the instructions, which are themselves a `##` section. */
function parseEntries(spec: string): Entry[] {
  return spec.split(/^### /m).slice(1).map((block) => {
    const [heading = '', ...lines] = block.split(/^## /m)[0]!.split('\n')
    const fields = lines.flatMap((line) => {
      const match = /^- \*\*(.+?):\*\* (.+)$/.exec(line)
      return match ? [[match[1]!, match[2]!] as const] : []
    })
    return { heading, fields: Object.fromEntries(fields) }
  })
}

/** What a Check names that isn't there: a file, or a test in one. */
function brokenReferences(check: string): string[] {
  if (check === 'none') return []
  return check.split('; ').flatMap((reference) => {
    const match = /^`([^`]+)`(?: "(.+)")?$/.exec(reference)
    if (!match) return [`not a path and a test's title: ${reference}`]
    const [, path = '', title] = match
    if (!existsSync(join(root, path))) return [`no such file: ${path}`]
    // Titles are written in quotes of any kind, which may escape the quotes inside them.
    const titles = [...read(path).matchAll(/\b(?:test|it)\(\s*(['"`])((?:\\.|(?!\1).)*)\1/g)]
      .map((found) => found[2]!.replace(/\\(.)/g, '$1'))
    return title === undefined || titles.includes(title) ? [] : [`no such test in ${path}: ${title}`]
  })
}

describe('SPEC.md', () => {
  const entries = parseEntries(read('SPEC.md'))

  test('has entries, each under its own heading', () => {
    const headings = entries.map((entry) => entry.heading)
    expect(headings.length).toBeGreaterThan(0)
    expect(headings.filter((heading, index) => headings.indexOf(heading) !== index)).toEqual([])
  })

  test.each(entries)('$heading', ({ fields }) => {
    expect(Object.keys(fields).filter((name) => !['Why', 'Rejected', 'Raised by', 'Check'].includes(name))).toEqual([])
    expect(fields).toMatchObject({ Why: expect.any(String), Check: expect.any(String) })
    expect(['user', 'agent', 'unknown']).toContain(fields['Raised by'])
    expect(brokenReferences(fields.Check!)).toEqual([])
  })
})

test.each(['SPEC.md', 'CLAUDE.md', 'PLAN.md', 'docs/implementation-notes.md'])('%s names only files that exist', (doc) => {
  const text = read(doc)
  const links = [...text.matchAll(/\]\((?!https?:|#)([^)#]+)/g)].map((match) => join(doc, '..', match[1]!))
  // Paths from the root only. Placeholders, globs and paths with a line number don't match.
  const paths = [...text.matchAll(/`((?:src|e2e|docs|scripts)\/[\w./-]+)`/g)].map((match) => match[1]!)
  expect([...links, ...paths].filter((path) => !existsSync(join(root, path)))).toEqual([])
})
