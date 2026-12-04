import { useCallback, useEffect, useState } from "react"

const STORAGE_KEY = 'listenbrainz-user'

// The ListenBrainz username saved in this browser. `ready` is false until it has been read.
export const useListenBrainzUser = () => {
  const [user, setUserState] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    try { setUserState(localStorage.getItem(STORAGE_KEY)) } catch { /* storage unavailable */ }
    setReady(true)
  }, [])

  const setUser = useCallback((name: string) => {
    try { localStorage.setItem(STORAGE_KEY, name) } catch { /* only kept for this visit */ }
    setUserState(name)
  }, [])

  return { user, ready, setUser }
}
