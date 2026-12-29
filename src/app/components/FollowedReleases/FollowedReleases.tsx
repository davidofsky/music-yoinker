"use client"
import { useCallback, useEffect, useState } from "react"
import axios from "axios"
import Link from "next/link"
import { App, Flex, Typography } from "antd"
import MediaGrid from "../MediaGrid/MediaGrid"
import { useFollowing } from "@/app/hooks/useFollowing"
import { IAlbum } from "@/app/interfaces/album.interface"

const { Title, Text } = Typography

const FollowedReleases = () => {
  const { artists } = useFollowing()
  const { message } = App.useApp()
  const [releases, setReleases] = useState<IAlbum[] | null>(null)

  const loadReleases = useCallback(async () => {
    try {
      setReleases((await axios.get("/api/following/releases")).data)
    } catch (error) {
      console.error("Failed to load new releases:", error)
      message.error("Could not load the new releases.")
    }
  }, [message])

  useEffect(() => { loadReleases() }, [loadReleases])

  if (!artists?.length || !releases) return null

  return (
    <Flex vertical align="center" gap="middle" style={{ width: '100%' }}>
      <Flex vertical align="center">
        <Title level={3} style={{ margin: 0 }}>New releases</Title>
        <Link href="/following">Following {artists.length} {artists.length === 1 ? 'artist' : 'artists'}</Link>
      </Flex>
      {releases.length > 0
        ? <MediaGrid kind="album" items={releases} />
        : <Text type="secondary">Nothing new in the last 30 days</Text>}
    </Flex>
  )
}

export default FollowedReleases
