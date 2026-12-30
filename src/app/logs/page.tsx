"use client";
import { useState } from "react";
import { Flex, Layout, Switch, Typography, theme } from "antd";
import { LogList } from "../components/LogList/LogList";

const { Header, Content } = Layout;
const { Title, Text } = Typography;
const { useToken } = theme;

export default function Logs() {
  const { token } = useToken();
  const [sticky, setSticky] = useState(true);

  return (
    <Layout style={{ height: 'calc(100dvh - var(--player-height, 0px))' }}>
      <Header style={{ height: 'auto', lineHeight: 'normal', padding: '12px 16px', borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        <Flex align="center" justify="space-between">
          <Title level={4} style={{ margin: 0 }}>Server Logs</Title>
          <Flex align="center" gap="small">
            <Text type="secondary">Stick to bottom</Text>
            <Switch size="small" aria-label="Stick to bottom" checked={sticky} onChange={setSticky} />
          </Flex>
        </Flex>
      </Header>
      <Content style={{ minHeight: 0 }}>
        <LogList sticky={sticky} onStickyChange={setSticky} />
      </Content>
    </Layout>
  );
}
