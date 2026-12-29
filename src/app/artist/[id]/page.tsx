"use client"
import { useContext, useEffect, useRef, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import axios from "axios"
import Image from "next/image"
import { Avatar, Button, Empty, Flex, Layout, Segmented, Spin, Typography } from "antd"
import { FaArrowLeft, FaUser } from "react-icons/fa"
import { LoadingCtx } from "@/app/context"
import FollowButton from "@/app/components/FollowButton/FollowButton"
import MediaGrid, { GRID_CONTENT_STYLE } from "@/app/components/MediaGrid/MediaGrid"
import { IAlbum } from "@/app/interfaces/album.interface"
import { IArtist } from "@/app/interfaces/artist.interface"
import { MusicSource } from "@/app/interfaces/source.interface"

const { Content } = Layout
const { Title } = Typography

const PORTRAIT_STYLE = {
  width: 192,
  height: 192,
  borderRadius: '50%',
  objectFit: 'cover' as const,
  border: '4px solid #333',
  boxShadow: '0 0 40px rgba(0,0,0,0.6)',
}

type Tab = 'albums' | 'singles' | 'similar'

const TAB_LABELS: Record<Tab, string> = { albums: 'Albums', singles: 'Singles', similar: 'Similar artists' }

const Artist = ({ id, source }: { id: string; source: string | null }) => {
  const searchParams = useSearchParams()
  // In the url, so going back from a similar artist returns to that tab.
  const tabParam = searchParams.get('tab')
  const tab: Tab = tabParam === 'singles' || tabParam === 'similar' ? tabParam : 'albums'
  const router = useRouter()
  const [, setLoading] = useContext(LoadingCtx)!
  const [releases, setReleases] = useState<Array<IAlbum>>([])
  const [similar, setSimilar] = useState<Array<IArtist> | null>(null)
  const [similarFailed, setSimilarFailed] = useState(false)
  const similarLoading = useRef(false)
  const [name, setName] = useState('')
  const [picture, setPicture] = useState('')

  useEffect(() => {
    // Has its own spinner: it can take a while, and the page stays usable meanwhile.
    if (tab === 'similar') {
      loadSimilar()
      return
    }

    let active = true
    const load = async () => {
      setLoading(true)
      setReleases([])
      try {
        const fetched = await fetchReleases(tab)
        if (active) setReleases(fetched)
      } catch (error) {
        console.error("Failed to load artist:", error)
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => {
      active = false
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  // Also fills in the header; returns the releases.
  const fetchReleases = async (type: 'albums' | 'singles'): Promise<IAlbum[]> => {
    const result = await axios.get<IAlbum[]>("/api/artist", { params: { id, type, source } })
    const artist = findArtist(result.data)
    if (artist) {
      setName(artist.name)
      setPicture(artist.picture)
    }
    return result.data
  }

  const findArtist = (from: IAlbum[]) =>
    from.flatMap(a => a.artists).find(a => String(a.id) === id) ?? from[0]?.artists[0]

  // Keeps going when you switch tabs, so coming back doesn't start over.
  const loadSimilar = async () => {
    if (similar || similarLoading.current) return
    similarLoading.current = true
    setSimilarFailed(false)
    try {
      // The name only comes with the releases, and some artists have no albums.
      const artistName = name
        || findArtist(await fetchReleases('albums'))?.name
        || findArtist(await fetchReleases('singles'))?.name
      const result = artistName
        ? await axios.get<IArtist[]>("/api/artist/similar", { params: { name: artistName, source } })
        : { data: [] }
      setSimilar(result.data)
    } catch (error) {
      console.error("Failed to load similar artists:", error)
      setSimilarFailed(true)
    } finally {
      similarLoading.current = false
    }
  }

  const changeTab = (value: Tab) => {
    const newParams = new URLSearchParams(searchParams)
    newParams.set('tab', value)
    window.history.replaceState({}, '', `?${newParams}`)
  }

  const refreshReleases = async () => {
    if (tab === 'similar') return
    try {
      setReleases(await fetchReleases(tab))
    } catch (error) {
      console.error("Failed to refresh artist:", error)
    }
  }

  return (
    <div style={{ minHeight: '100vh' }}>
      <div
        style={{
          position: 'relative',
          padding: '64px 32px 48px',
          ...(picture ? { backgroundImage: `url(${picture})`, backgroundSize: 'cover', backgroundPosition: 'center 20%' } : {}),
        }}
      >
        <Flex
          vertical
          align="center"
          gap="middle"
          style={{
            position: 'relative',
            padding: 32,
            borderRadius: 16,
            background: 'linear-gradient(180deg, rgba(0,0,0,0.4) 0%, rgba(0,0,0,0.85) 100%)',
            backdropFilter: 'blur(6px)',
          }}
        >
          <Button
            style={{ position: 'absolute', top: 0, left: 0 }}
            icon={<FaArrowLeft />}
            onClick={() => router.back()}
          >
            Back
          </Button>
          {picture ? (
            <Image style={PORTRAIT_STYLE} src={picture} alt={name} width={192} height={192} />
          ) : (
            <Avatar style={PORTRAIT_STYLE} size={192} icon={<FaUser />} />
          )}
          <Title style={{ color: '#fff', margin: 0, textAlign: 'center' }}>{name}</Title>
          {name && (
            <FollowButton
              artist={{
                id,
                source: (source as MusicSource | null) ?? releases[0]?.source ?? 'tidal',
                name,
                picture,
              }}
            />
          )}
        </Flex>
      </div>

      <Flex vertical align="center" gap="middle" style={{ marginTop: '1em' }}>
        <Title level={3} style={{ margin: 0 }}>
          {TAB_LABELS[tab]}
        </Title>
        <Segmented
          value={tab}
          onChange={changeTab}
          options={(Object.keys(TAB_LABELS) as Tab[]).map(value => ({ label: TAB_LABELS[value], value }))}
        />
      </Flex>
      <Content style={GRID_CONTENT_STYLE}>
        {tab !== 'similar' && (
          <MediaGrid kind="album" items={releases} onDownloadsFinished={refreshReleases} />
        )}
        {tab === 'similar' && !similar && !similarFailed && <Spin size="large" />}
        {tab === 'similar' && similarFailed && <Empty description="Could not load similar artists. Try again later." />}
        {tab === 'similar' && similar?.length === 0 && <Empty description="No similar artists found" />}
        {tab === 'similar' && similar && similar.length > 0 && <MediaGrid kind="artist" items={similar} />}
      </Content>
    </div>
  )
}

// The key starts every artist fresh, or the previous one's name and releases would linger.
const ArtistPage = () => {
  const { id } = useParams<{ id: string }>()
  const source = useSearchParams().get('source')
  return <Artist key={`${source}-${id}`} id={id} source={source} />
}

export default ArtistPage
