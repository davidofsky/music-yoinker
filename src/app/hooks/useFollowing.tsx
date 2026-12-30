import { useCallback, useEffect, useState } from "react"
import axios from "axios"
import { App } from "antd"
import { IFollowedArtist } from "../interfaces/following.interface"

export const useFollowing = () => {
  const [artists, setArtists] = useState<IFollowedArtist[] | null>(null)
  const { message } = App.useApp()

  const update = useCallback(async (request: Promise<{ data: IFollowedArtist[] }>) => {
    try {
      setArtists((await request).data)
    } catch (error) {
      console.error("Failed to load or change followed artists:", error)
      message.error({ content: "Could not load or change the artists you follow.", key: "following" })
    }
  }, [message])

  useEffect(() => { update(axios.get("/api/following")) }, [update])

  const follow = (artist: Omit<IFollowedArtist, 'autoDownload'>) => update(axios.post("/api/following", artist))

  const unfollow = ({ id, source }: Pick<IFollowedArtist, 'id' | 'source'>) =>
    update(axios.delete("/api/following", { params: { id, source } }))

  const setAutoDownload = ({ id, source }: Pick<IFollowedArtist, 'id' | 'source'>, autoDownload: boolean) =>
    update(axios.patch("/api/following", { id, source, autoDownload }))

  return { artists, follow, unfollow, setAutoDownload }
}
