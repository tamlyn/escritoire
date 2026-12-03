import { Chunk, presentableDiff } from '@codemirror/merge'
import { Text } from '@codemirror/state'
import { expect, test } from 'vitest'
import { lineDiffConfig } from './line-diff'

const before = `## Structure

Six acts plus an opener and a finale. Each slide has a key message.

Opener   — The news is scary.
Act 1    — People have always been scared of the future
Act 2    — Your grandparents' world
Act 3    — The new engine: AI
           3a. What it is and what it unlocks
           3b. The compressed century (science and maths)
Act 4    — The big fix: climate and energy
Act 5    — Your life
Finale   — You're not a passenger
`

const after = `## Format

- Main path plus side quests.
- The reader controls the pace.

## Structure

Opener   — The news is scary.
Act 1    — People have always been scared of the future
Act 2    — Your grandparents' world
Act 3    — The big fix: climate and energy
Act 4    — The new engine: AI
           4a. What it might unlock
           4b. The compressed century (science and maths)
Act 5    — Your life
Finale   — You're not a passenger
`

function changedLines(a: string, b: string) {
  const docA = Text.of(a.split('\n'))
  const docB = Text.of(b.split('\n'))
  return Chunk.build(docA, docB, lineDiffConfig).map((chunk) => ({
    a: docA.sliceString(chunk.fromA, chunk.endA),
    b: docB.sliceString(chunk.fromB, chunk.endB),
  }))
}

test('keeps unchanged lines between changes out of the chunks', () => {
  expect(changedLines(before, after)).toEqual([
    // The merge package joins changes separated by only a blank line.
    {
      a: '## Structure\n\nSix acts plus an opener and a finale. Each slide has a key message.',
      b: '## Format\n\n- Main path plus side quests.\n- The reader controls the pace.\n\n## Structure',
    },
    {
      a: 'Act 3    — The new engine: AI\n           3a. What it is and what it unlocks\n           3b. The compressed century (science and maths)\nAct 4    — The big fix: climate and energy',
      b: 'Act 3    — The big fix: climate and energy\nAct 4    — The new engine: AI\n           4a. What it might unlock\n           4b. The compressed century (science and maths)',
    },
  ])
})

test('highlights the words that changed within a changed line', () => {
  const a = 'What it is and what it unlocks\n'
  const b = 'What it might unlock\n'
  const words = presentableDiff(a, b, lineDiffConfig).map((change) => [
    a.slice(change.fromA, change.toA),
    b.slice(change.fromB, change.toB),
  ])
  expect(words).toEqual([['is and what it unlocks', 'might unlock']])
})
