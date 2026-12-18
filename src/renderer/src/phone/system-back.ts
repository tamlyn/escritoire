import { useEffect, useRef } from 'react'

const key = 'escritoirePhoneBack'

function isOurs(state: unknown): boolean {
  return typeof state === 'object' && state !== null && key in state
}

/**
 * Makes the system's Back (Android's button or gesture, a browser's Back) do
 * what the screen's Back button does while something is open.
 *
 * The phone's views aren't a stack: each knows where Back goes. So rather than
 * mirroring them in history, history holds one entry of ours while anything is
 * open, and that entry being popped is a press of Back. It survives a reload,
 * like the open view does, so it's picked up again on mounting.
 */
export function useSystemBack(open: boolean, back: () => void): void {
  const armed = useRef(isOurs(history.state))
  // Popping our own entry, once nothing is open, isn't a press of Back.
  const consuming = useRef(false)
  const latest = useRef({ open, back })
  latest.current = { open, back }

  useEffect(() => {
    if (open && !armed.current) {
      history.pushState({ [key]: true }, '')
      armed.current = true
    } else if (!open && armed.current) {
      armed.current = false
      consuming.current = true
      history.back()
    }
  }, [open])

  useEffect(() => {
    const onPopState = () => {
      if (consuming.current) {
        consuming.current = false
        return
      }
      armed.current = false
      if (!latest.current.open) return
      // Stands in until Back has gone somewhere, which a file that can't be saved stops.
      history.pushState({ [key]: true }, '')
      armed.current = true
      latest.current.back()
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])
}
