"use client"
import { useState } from "react"
import { Button, Flex, Switch } from "antd"
import { FaBell, FaCheck } from "react-icons/fa"
import { useFollowing } from "@/app/hooks/useFollowing"
import { IFollowedArtist } from "@/app/interfaces/following.interface"

type Props = {
  artist: Omit<IFollowedArtist, 'autoDownload'>
}

const FollowButton = ({ artist }: Props) => {
  const { artists, follow, unfollow, setAutoDownload } = useFollowing()
  const [saving, setSaving] = useState(false)
  if (!artists) return null

  const followed = artists.find(a => a.id === artist.id && a.source === artist.source)

  const toggle = async () => {
    setSaving(true)
    await (followed ? unfollow(artist) : follow(artist))
    setSaving(false)
  }

  return (
    <Flex wrap align="center" justify="center" gap="middle">
      <Button
        type={followed ? 'default' : 'primary'}
        icon={followed ? <FaCheck /> : <FaBell />}
        loading={saving}
        onClick={toggle}
      >
        {followed ? 'Following' : 'Follow'}
      </Button>
      {followed && (
        <Flex align="center" gap="small" style={{ color: '#fff' }}>
          <Switch
            aria-label="Download new releases automatically"
            checked={followed.autoDownload}
            onChange={(checked) => setAutoDownload(artist, checked)}
          />
          Download new releases
        </Flex>
      )}
    </Flex>
  )
}

export default FollowButton
