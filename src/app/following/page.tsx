"use client"
import Link from "next/link"
import { Avatar, Button, Empty, Flex, Layout, Spin, Switch, Typography, theme } from "antd"
import { FaUser } from "react-icons/fa"
import Logo from "@/app/components/Logo/Logo"
import { GRID_CONTENT_STYLE } from "@/app/components/MediaGrid/MediaGrid"
import { useFollowing } from "@/app/hooks/useFollowing"
import { sourceLabel } from "@/app/interfaces/source.interface"

const { Title, Text } = Typography

const FollowingPage = () => {
  const { artists, unfollow, setAutoDownload } = useFollowing()
  const { token } = theme.useToken()

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header style={{ height: 'auto', lineHeight: 'normal', borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        <Flex justify="center" style={{ padding: '24px 0' }}><Logo /></Flex>
      </Layout.Header>
      <Layout.Content style={GRID_CONTENT_STYLE}>
        <Flex vertical gap="middle" style={{ width: '100%', maxWidth: 720 }}>
          <Title level={3} style={{ margin: 0, textAlign: 'center' }}>Following</Title>
          {!artists && <Spin />}
          {artists?.length === 0 && <Empty description="Follow an artist from their page to see new releases here" />}
          {artists?.map(artist => (
            <Flex key={`${artist.source}:${artist.id}`} wrap align="center" justify="space-between" gap="middle">
              <Link href={`/artist/${artist.id}?source=${artist.source}`}>
                <Flex align="center" gap="middle">
                  <Avatar size={48} src={artist.picture || undefined} icon={<FaUser />} />
                  <Flex vertical>
                    <Text strong>{artist.name}</Text>
                    <Text type="secondary">{sourceLabel(artist.source)}</Text>
                  </Flex>
                </Flex>
              </Link>
              <Flex align="center" gap="small">
                <Switch
                  aria-label={`Download new releases of ${artist.name} automatically`}
                  checked={artist.autoDownload}
                  onChange={(checked) => setAutoDownload(artist, checked)}
                />
                <Text>Download new releases</Text>
                <Button onClick={() => unfollow(artist)}>Unfollow</Button>
              </Flex>
            </Flex>
          ))}
        </Flex>
      </Layout.Content>
    </Layout>
  )
}

export default FollowingPage
