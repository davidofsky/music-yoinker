"use client"
import { useState } from "react"
import { Alert, Button, Flex, Layout, Progress, Table, Tag, Typography, Upload, theme } from "antd"
import { FaFileImport } from "react-icons/fa"
import Logo from "@/app/components/Logo/Logo"
import { GRID_CONTENT_STYLE } from "@/app/components/MediaGrid/MediaGrid"
import { ImportRow, useSpotifyImport } from "@/app/hooks/useSpotifyImport"
import { sourceLabel } from "@/app/interfaces/source.interface"
import { parseExportify } from "@/app/utils/exportifyCsv"

const { Text, Title, Link } = Typography

const ImportPage = () => {
  const { token } = theme.useToken()
  const { rows, matching, downloadable, start, reset, retry, download, downloadState } = useSpotifyImport()
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  const openFile = async (file: File) => {
    setError(null)
    try {
      start(parseExportify(await file.text()))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const downloadAll = async () => {
    setSending(true)
    setError(null)
    try {
      await download()
    } catch {
      setError('Something went wrong while adding the songs to the queue. Try again later.')
    } finally {
      setSending(false)
    }
  }

  const count = (status: 'found' | 'library' | 'missing' | 'failed') => rows.filter(r => r.result?.status === status).length
  const done = rows.filter(r => r.result).length

  const statusTag = ({ result }: ImportRow) => {
    if (!result) return <Tag>{matching ? 'Waiting' : 'Not searched'}</Tag>
    if (result.status === 'library') return <Tag color="green">In library</Tag>
    if (result.status === 'missing') return <Tag color="red">Not found</Tag>
    if (result.status === 'failed') return <Tag color="orange">Search failed</Tag>
    switch (downloadState(result.track)) {
      case 'downloaded': return <Tag color="green">In library</Tag>
      case 'queued': return <Tag color="blue">In queue</Tag>
      case 'failed': return <Tag color="red">Download failed</Tag>
      default: return <Tag color="cyan">Found on {sourceLabel(result.track.source)}</Tag>
    }
  }

  const albumCell = ({ song, result }: ImportRow) => {
    if (result?.status !== 'found' || result.sameAlbum) return song.album
    return (
      <Flex vertical>
        <Text>{result.track.album.title}</Text>
        {song.album && <Text type="secondary" style={{ fontSize: 12 }}>instead of {song.album}</Text>}
      </Flex>
    )
  }

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header style={{ height: 'auto', lineHeight: 'normal', borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        <Flex vertical align="center" style={{ padding: '24px 0' }}><Logo /></Flex>
      </Layout.Header>
      <Layout.Content style={GRID_CONTENT_STYLE}>
        <Flex vertical gap="middle" style={{ width: '100%', maxWidth: 1000 }}>
          <Title level={3} style={{ margin: 0, textAlign: 'center' }}>Spotify import</Title>
          {error && <Alert type="error" showIcon title={error} />}

          {rows.length === 0 ? (
            <>
              <Text style={{ textAlign: 'center' }}>
                Export a playlist from <Link href="https://exportify.app/" target="_blank">Exportify</Link>
              </Text>
              <Upload.Dragger accept=".csv" maxCount={1} beforeUpload={file => { openFile(file); return false }}>
                <Flex vertical align="center" gap="small" style={{ padding: 24 }}>
                  <FaFileImport size={48} />
                  <Text>Click or drop a CSV file</Text>
                </Flex>
              </Upload.Dragger>
            </>
          ) : (
            <>
              <Flex wrap align="center" justify="space-between" gap="small">
                <Text>{count('found') + count('library')} of {rows.length} songs found{count('missing') > 0 && `, ${count('missing')} not found`}{count('failed') > 0 && `, ${count('failed')} failed`}</Text>
                <Flex wrap gap="small">
                  <Button onClick={reset}>Reset</Button>
                  {!matching && count('failed') > 0 && <Button onClick={retry}>Retry failed searches</Button>}
                  <Button type="primary" loading={sending} disabled={matching || downloadable.length === 0} onClick={downloadAll}>
                    Download {downloadable.length} {downloadable.length === 1 ? 'song' : 'songs'}
                  </Button>
                </Flex>
              </Flex>
              {matching && <Progress percent={Math.floor(done / rows.length * 100)} status="active" strokeColor={token.colorPrimary} />}
              <Table<ImportRow>
                size="small"
                rowKey="id"
                dataSource={rows}
                scroll={{ x: 700 }}
                pagination={{ defaultPageSize: 20, hideOnSinglePage: true }}
                columns={[
                  { title: 'Song', render: (_, r) => r.song.title },
                  { title: 'Artist', render: (_, r) => r.song.artists.join(', ') },
                  { title: 'Album', render: (_, r) => albumCell(r) },
                  { title: 'Status', width: 150, render: (_, r) => statusTag(r) },
                ]}
              />
            </>
          )}
        </Flex>
      </Layout.Content>
    </Layout>
  )
}

export default ImportPage