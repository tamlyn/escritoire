import type { TabDropTarget, WorkspaceImperativeHandle } from 'react-resizable-panels'
import { tabsetsIn } from './layout-tree'
import type { Tab, TabData } from './tabs'

/** A drag that opens a new tab where it drops (a file from the tree, the new tab button), carrying the tab as JSON. */
export const newTabDragType = 'application/x-escritoire-new-tab'

export function startNewTabDrag(event: React.DragEvent, tab: Tab) {
  event.dataTransfer.setData(newTabDragType, JSON.stringify(tab))
  event.dataTransfer.effectAllowed = 'copy'
}

type Workspace = WorkspaceImperativeHandle<TabData>
type Area = { left: number; top: number; width: number; height: number }
type Placement = { target: TabDropTarget; area: Area }

const edges = ['left', 'right', 'top', 'bottom'] as const

/** The workspace's native hit areas, expressed as targets for its public moveTab API. */
export function tabPlacement(workspace: Workspace, root: HTMLElement, element: Element, x: number, y: number): Placement | undefined {
  const tabset = element.closest<HTMLElement>('[data-tabset-id]')
  const tabsetId = tabset?.dataset.tabsetId
  const model = workspace.getModel()
  if (model.root.type === 'split' && !model.maximizedTabsetId
      && !element.closest('[data-floating-tabset], [data-tabset-header]')) {
    const layout = root.querySelector(':scope > [data-workspace-layout]')?.getBoundingClientRect()
    if (layout) {
      const edge = nearestEdge(x - layout.left, y - layout.top, layout.width, layout.height)
      if (edge.distance < 16) return { target: { edge: edge.side }, area: edgeArea(layout, edge.side, 0.33) }
    }
  }
  if (!tabset || !tabsetId || !root.contains(tabset)) return
  const tabList = element.closest<HTMLElement>('[data-tab-list]')
  if (tabList) {
    const tabs = [...tabList.querySelectorAll('[data-tab]')].map((tab) => tab.getBoundingClientRect())
    const before = tabs.findIndex((tab) => x < tab.left + tab.width / 2)
    const index = before < 0 ? tabs.length : before
    const tab = tabs[index] ?? tabs.at(-1) ?? tabList.getBoundingClientRect()
    return {
      target: { index, tabsetId },
      area: { left: before < 0 && tabs.length ? tab.right : tab.left, top: tab.top + 5, width: 2, height: tab.height - 10 },
    }
  }
  const panels = element.closest<HTMLElement>('[data-tab-panels]')
  if (!panels) return
  const area = panels.getBoundingClientRect()
  const targetTabset = [...tabsetsIn(model)].find(({ id }) => id === tabsetId)
  if (!targetTabset?.tabs.length || tabset.hasAttribute('data-tabset-floating') || !area.width || !area.height) {
    return { target: { region: 'center', tabsetId }, area }
  }
  const edge = nearestEdge((x - area.left) / area.width, (y - area.top) / area.height, 1, 1)
  return edge.distance < 0.25
    ? { target: { region: edge.side, tabsetId }, area: edgeArea(area, edge.side, 0.5) }
    : { target: { region: 'center', tabsetId }, area }
}

function nearestEdge(x: number, y: number, width: number, height: number) {
  const distances = { left: x, right: width - x, top: y, bottom: height - y }
  const side = edges.reduce((a, b) => distances[b] < distances[a] ? b : a)
  return { side, distance: distances[side] }
}

function edgeArea({ left, top, width, height }: Area, edge: typeof edges[number], fraction: number): Area {
  if (edge === 'left' || edge === 'right') {
    const size = width * fraction
    return { left: edge === 'left' ? left : left + width - size, top, width: size, height }
  }
  const size = height * fraction
  return { left, top: edge === 'top' ? top : top + height - size, width, height: size }
}

/** Opens a dropped tab at the target, or moves it there if it's already open (a file's tab has a stable id). */
export function dropTab(workspace: Workspace, tab: Tab, target: TabDropTarget) {
  const existing = [...tabsetsIn(workspace.getModel())].some((tabset) => tabset.tabs.some(({ id }) => id === tab.id))
  if (existing) {
    workspace.moveTab(tab.id, target)
    workspace.selectTab(tab.id)
  } else if ('index' in target || ('region' in target && target.region === 'center')) {
    workspace.addTab(tab, target)
  } else {
    // Add the source to an existing tabset, then use the same split operation as an open tab's drag.
    workspace.addTab(tab, { tabsetId: 'tabsetId' in target ? target.tabsetId : undefined, select: false })
    workspace.moveTab(tab.id, target)
    workspace.selectTab(tab.id)
  }
}
