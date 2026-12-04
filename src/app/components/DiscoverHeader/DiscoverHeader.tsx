"use client"
import { Flex, Layout, Typography, theme } from "antd"
import { FaHeadphones } from "react-icons/fa"
import Logo from "../Logo/Logo"

const { Text } = Typography

type Props = {
  // Only shown once someone is connected.
  username: string | null | undefined
}

const DiscoverHeader = ({ username }: Props) => {
  const { token } = theme.useToken()
  return (
    <Layout.Header style={{ height: 'auto', lineHeight: 'normal', borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
      <Flex vertical align="center" gap="middle" style={{ padding: '24px 0' }}>
        <Logo />
        {username && (
          <Flex align="center" gap={6} style={{ whiteSpace: 'nowrap' }}>
            <FaHeadphones color={token.colorTextSecondary} />
            <Text type="secondary">{username}</Text>
          </Flex>
        )}
      </Flex>
    </Layout.Header>
  )
}

export default DiscoverHeader
