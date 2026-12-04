import { useCallback, useContext, useEffect, useState } from "react"
import axios from "axios"
import { LoadingCtx } from "@/app/context"
import type { DiscoverFeed } from "@/lib/discovery"

// This week's suggestions. The server caches them 6h; reload(true) rebuilds.
export const useDiscoverFeed = (username: string | null | undefined) => {
  const [, setLoading] = useContext(LoadingCtx)!
  const [feed, setFeed] = useState<DiscoverFeed | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (user: string, refresh = false) => {
    setLoading(true)
    setError(null)
    setFeed(null)
    try {
      const result = await axios.get<DiscoverFeed>('/api/discover', { params: { user, refresh: refresh ? 1 : undefined } })
      setFeed(result.data)
    } catch {
      setError('Could not build your discovery feed. Try again in a moment.')
    } finally {
      setLoading(false)
    }
  }, [setLoading])

  useEffect(() => {
    if (username) load(username)
  }, [username, load])

  const reload = useCallback((refresh = false) => { if (username) load(username, refresh) }, [load, username])

  return { feed, error, reload }
}
