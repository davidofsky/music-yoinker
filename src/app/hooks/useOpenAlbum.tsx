import { useContext } from "react"
import axios from "axios"
import { App } from "antd"
import { OpenAlbumCtx, LoadingCtx } from "@/app/context"
import { IAlbum } from "../interfaces/album.interface"

export const useOpenAlbum = () => {
  const [, setOpenAlbum] = useContext(OpenAlbumCtx)!
  const [, setLoading] = useContext(LoadingCtx)!
  const { message } = App.useApp()

  const openAlbum = async (album: IAlbum) => {
    setLoading(true)
    try {
      const result = await axios.get("/api/album", {
        params: { id: album.id, source: album.source }
      })
      setOpenAlbum({
        Title: album.title,
        Artist: album.artists[0].name,
        ArtistId: album.artists[0].id,
        Source: album.source,
        Type: "Album",
        Tracks: result.data,
        ReleaseDate: album.releaseDate
      })
    } catch (error) {
      console.error("Failed to open album:", error)
      message.error("Could not open this album. Try again later.")
    } finally {
      setLoading(false)
    }
  }

  return { openAlbum }
}
