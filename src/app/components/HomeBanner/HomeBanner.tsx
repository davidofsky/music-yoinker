"use client"
import Link from "next/link";
import { Flex, Typography, theme } from "antd";
import { FaArrowRight } from "react-icons/fa";
import type { IconType } from "react-icons";

type Props = { href: string; title: string; icon: IconType };

// Links to the other pages, on the empty homepage.
const HomeBanner = ({ href, title, icon: Icon }: Props) => {
  const { token } = theme.useToken();
  return (
    <Link href={href} style={{ width: '100%', maxWidth: 270 }}>
      <Flex
        align="center"
        gap="large"
        style={{
          padding: '24px 28px',
          borderRadius: 16,
          border: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <Icon size={44} color="#fff" style={{ flexShrink: 0 }} />
        <Flex vertical style={{ flex: 1, minWidth: 0 }}>
          <Typography.Title level={3} style={{ margin: 0, color: '#fff', fontFamily: 'var(--font-bbh-bogle)' }}>{title}</Typography.Title>
        </Flex>
        <FaArrowRight size={20} color="#fff" style={{ flexShrink: 0 }} />
      </Flex>
    </Link>
  );
};

export default HomeBanner;
