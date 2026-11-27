import { Chunk } from '@codemirror/merge'
import { EditorState, Text } from '@codemirror/state'
import { expect, test } from 'vitest'
import { chunkAtLine } from './change-markers'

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
