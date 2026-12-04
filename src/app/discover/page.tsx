"use client"
import { Button, Flex, Layout, Result, Spin } from "antd"
import { GRID_CONTENT_STYLE } from "@/app/components/MediaGrid/MediaGrid"
import DiscoverHeader from "@/app/components/DiscoverHeader/DiscoverHeader"
import ListenBrainzConnect from "@/app/components/ListenBrainzConnect/ListenBrainzConnect"
import SimilarArtists from "@/app/components/SimilarArtists/SimilarArtists"
import DiscoverTracks from "@/app/components/DiscoverTracks/DiscoverTracks"
import { useListenBrainzUser } from "@/app/hooks/useListenBrainzUser"
import { useDiscoverFeed } from "@/app/hooks/useDiscoverFeed"
import { useDiscoverMatches } from "@/app/hooks/useDiscoverMatches"

const DiscoverPage = () => {
  const { user, ready, setUser } = useListenBrainzUser()
  const { feed, error, reload } = useDiscoverFeed(user)
  const { shown, matching, hasMore, loadMore } = useDiscoverMatches(feed)

  const body = (() => {
    if (!ready) return <Spin />
    if (!user) return <ListenBrainzConnect onConnect={setUser} />
    if (error) return <Result status="warning" title={error} extra={<Button onClick={() => reload(true)}>Try again</Button>} />
    if (!feed) return null

    return (
      <Flex vertical gap="large" style={{ width: '100%', maxWidth: 1240 }}>
        <SimilarArtists artists={feed.artists} />
        <DiscoverTracks
          total={feed.tracks.length}
          shown={shown}
          matching={matching}
          hasMore={hasMore}
          onLoadMore={loadMore}
        />
      </Flex>
    )
  })()

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <DiscoverHeader username={user} />
      <Layout.Content style={GRID_CONTENT_STYLE}>{body}</Layout.Content>
    </Layout>
  )
}

export default DiscoverPage
