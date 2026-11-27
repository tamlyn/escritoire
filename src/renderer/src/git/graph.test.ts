import { expect, test } from 'vitest'
import { layoutGraph } from './graph'

const commit = (hash: string, ...parents: string[]) => ({ hash, parents })

test('keeps a straight history in one lane', () => {
  const graph = layoutGraph([commit('c', 'b'), commit('b', 'a'), commit('a')])
  expect(graph.width).toBe(1)
  expect(graph.rows.map((r) => r.lane)).toEqual([0, 0, 0])
  // Nothing leads into the tip from above.
  expect(graph.rows[0]!.lines).toEqual([{ x1: 0, y1: 0.5, x2: 0, y2: 1, colour: 0 }])
  expect(graph.rows[1]!.lines).toEqual([
    { x1: 0, y1: 0, x2: 0, y2: 0.5, colour: 0 },
    { x1: 0, y1: 0.5, x2: 0, y2: 1, colour: 0 },
  ])
  // The root commit has nothing below it.
  expect(graph.rows[2]!.lines).toEqual([{ x1: 0, y1: 0, x2: 0, y2: 0.5, colour: 0 }])
})

test('opens a lane for a merged branch and closes it at the fork', () => {
  // merge ← main ← base, merge ← feature ← base
  const graph = layoutGraph([commit('merge', 'main', 'feature'), commit('feature', 'base'), commit('main', 'base'), commit('base')])
  expect(graph.width).toBe(2)
  expect(graph.rows.map((r) => r.lane)).toEqual([0, 1, 0, 0])
  const [merge, feature, main, base] = graph.rows
  expect(merge!.lines).toContainEqual({ x1: 0, y1: 0.5, x2: 1, y2: 1, colour: 1 })
  expect(feature!.colour).toBe(1)
  // main passes feature's row straight down.
  expect(feature!.lines).toContainEqual({ x1: 0, y1: 0, x2: 0, y2: 1, colour: 0 })
  // feature's lane waits for base alongside main's.
  expect(main!.lines).toContainEqual({ x1: 1, y1: 0, x2: 1, y2: 1, colour: 1 })
  // Both lanes join at base.
  expect(base!.lines).toEqual([
    { x1: 0, y1: 0, x2: 0, y2: 0.5, colour: 0 },
    { x1: 1, y1: 0, x2: 0, y2: 0.5, colour: 1 },
  ])
})

test('starts a branch tip in the first free lane and ends it at a parent another lane awaits', () => {
  const graph = layoutGraph([commit('a', 'base'), commit('b', 'base'), commit('base')])
  expect(graph.rows.map((r) => r.lane)).toEqual([0, 1, 0])
  expect(graph.rows[1]!.lines).toEqual([
    { x1: 0, y1: 0, x2: 0, y2: 1, colour: 0 },
    { x1: 1, y1: 0.5, x2: 0, y2: 1, colour: 1 },
  ])
})

test('joins a merge to a first parent awaited to its left when its second parent takes its lane', () => {
  const graph = layoutGraph([commit('a', 'base'), commit('m', 'base', 'q'), commit('q', 'base'), commit('base')])
  expect(graph.rows[1]!.lane).toBe(1)
  expect(graph.rows[1]!.lines).toEqual([
    { x1: 0, y1: 0, x2: 0, y2: 1, colour: 0 },
    { x1: 1, y1: 0.5, x2: 0, y2: 1, colour: 1 },
    { x1: 1, y1: 0.5, x2: 1, y2: 1, colour: 2 },
  ])
})

test('reuses a lane once its branch has ended', () => {
  // Two merged branches one after the other: the second takes the first's lane.
  const graph = layoutGraph([
    commit('m2', 'm1', 'f2'),
    commit('f2', 'm1'),
    commit('m1', 'base', 'f1'),
    commit('f1', 'base'),
    commit('base'),
  ])
  expect(graph.width).toBe(2)
  expect(graph.rows.map((r) => r.lane)).toEqual([0, 1, 0, 1, 0])
})

test('continues a merge whose second parent has more commits', () => {
  const graph = layoutGraph([commit('m', 'main', 'f2'), commit('f2', 'f1'), commit('main', 'base'), commit('f1', 'base'), commit('base')])
  expect(graph.width).toBe(2)
  expect(graph.rows.map((r) => r.lane)).toEqual([0, 1, 0, 1, 0])
  const [m, f2, main, f1, base] = graph.rows
  expect(m!.lines).toContainEqual({ x1: 0, y1: 0.5, x2: 1, y2: 1, colour: 1 })
  // f2 stays in the merged branch's lane and f1 receives it.
  expect(f2!.lines).toContainEqual({ x1: 1, y1: 0.5, x2: 1, y2: 1, colour: 1 })
  expect(f1!.lines).toContainEqual({ x1: 1, y1: 0, x2: 1, y2: 0.5, colour: 1 })
  // The side branch rejoins the main line at base.
  expect(f1!.lines).toContainEqual({ x1: 1, y1: 0.5, x2: 0, y2: 1, colour: 1 })
  expect(main!.lines).toContainEqual({ x1: 0, y1: 0.5, x2: 0, y2: 1, colour: 0 })
  expect(base!.lines).toEqual([{ x1: 0, y1: 0, x2: 0, y2: 0.5, colour: 0 }])
})

test('draws a line to every parent of an octopus merge', () => {
  const graph = layoutGraph([commit('o', 'a', 'b', 'c'), commit('a', 'base'), commit('b', 'base'), commit('c', 'base'), commit('base')])
  expect(graph.width).toBe(3)
  expect(graph.rows[0]!.lines.map((l) => l.x2)).toEqual([0, 1, 2])
  expect(graph.rows.map((r) => r.lane)).toEqual([0, 0, 1, 2, 0])
  // The three lanes converge on base.
  expect(graph.rows[4]!.lines.map((l) => l.x1)).toEqual([0])
})

test('keeps many branches forked from one commit narrow', () => {
  // Remote branch tips that each have one commit on top of the same base.
  const tips = Array.from({ length: 12 }, (_, i) => commit(`tip${i}`, 'base'))
  const graph = layoutGraph([...tips, commit('base')])
  expect(graph.width).toBe(2)
  expect(graph.rows.at(-1)!.lane).toBe(0)
})
