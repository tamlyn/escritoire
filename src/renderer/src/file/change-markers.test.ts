import { Chunk } from '@codemirror/merge'
import { EditorState, Text } from '@codemirror/state'
import { expect, test } from 'vitest'
import { chunkAtLine, revertChunk } from './change-markers'

function chunks(base: string, doc: string) {
  const state = EditorState.create({ doc })
  return { state, chunks: Chunk.build(Text.of(base.split('\n')), state.doc) }
}

test('finds the chunk a modified line belongs to', () => {
  const { state, chunks: found } = chunks('a\nb\nc', 'a\nB\nc')
  expect(chunkAtLine(state, found, 1)).toBeUndefined()
  const chunk = chunkAtLine(state, found, 2)
  expect(chunk && state.doc.sliceString(chunk.fromB, chunk.endB)).toBe('B')
})

test('puts a deletion on the line after it', () => {
  const { state, chunks: found } = chunks('a\nb\nc', 'a\nc')
  expect(chunkAtLine(state, found, 2)).toBe(found[0])
  expect(chunkAtLine(state, found, 1)).toBeUndefined()
})

test.each([
  ['a modified line', 'a\nb\nc', 'a\nB\nc'],
  ['a modified last line', 'a\nb', 'a\nB'],
  ['an added line', 'a\nc', 'a\nb\nc'],
  ['an added first line', 'b\nc', 'a\nb\nc'],
  ['added last lines', 'a', 'a\nb\nc'],
  ['a deleted line', 'a\nb\nc', 'a\nc'],
  ['deleted last lines', 'a\nb\nc', 'a'],
  ['a deleted first line', 'a\nb', 'b'],
  ['lines replaced by more lines', 'a\nb\nc', 'a\nx\ny\nz\nc'],
])('reverting %s puts back what was committed', (_, base, doc) => {
  const { state, chunks: found } = chunks(base, doc)
  expect(found).toHaveLength(1)
  const change = revertChunk(Text.of(base.split('\n')), state.doc, found[0]!)
  expect(state.update({ changes: change }).state.doc.toString()).toBe(base)
})
