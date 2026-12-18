import { useRef } from 'react'

/**
 * Defers an item's action until the menu has gone. A dialog opened sooner has
 * its focus taken by the closing menu and given back with all its input selected,
 * and focus given elsewhere is taken back to where the menu opened.
 */
export function useMenuActions() {
  const pending = useRef<(() => void) | null>(null)
  return {
    after: (action: () => void) => () => {
      pending.current = action
    },
    onCloseAutoFocus: (event: Event) => {
      const action = pending.current
      pending.current = null
      if (!action) return
      event.preventDefault()
      action()
    },
  }
}

export type MenuActions = ReturnType<typeof useMenuActions>
