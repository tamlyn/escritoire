import { describe, expect, it } from 'vitest'
import { urlAt } from './links'

describe('urlAt', () => {
  it('finds the address under the offset', () => {
    const text = '// see https://example.com/a and http://b.org'
    expect(urlAt(text, 10)).toBe('https://example.com/a')
    expect(urlAt(text, text.length - 2)).toBe('http://b.org')
    expect(urlAt(text, 2)).toBeNull()
  })

  it('leaves out a markdown link’s brackets and trailing punctuation', () => {
    expect(urlAt('[docs](https://example.com/docs).', 10)).toBe('https://example.com/docs')
    expect(urlAt('Go to https://example.com.', 10)).toBe('https://example.com')
  })

  it('keeps brackets that belong to the address', () => {
    expect(urlAt('(https://en.wikipedia.org/wiki/Foo_(bar))', 5)).toBe('https://en.wikipedia.org/wiki/Foo_(bar)')
  })
})
