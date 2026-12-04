"use client"
import { useState } from "react"
import axios from "axios"
import { Alert, Button, Flex, Input, Result } from "antd"
import { FaHeadphones } from "react-icons/fa"

// Asks for a ListenBrainz username and checks that it exists.
const ListenBrainzConnect = ({ onConnect }: { onConnect: (user: string) => void }) => {
  const [name, setName] = useState('')
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const connect = async () => {
    const user = name.trim()
    if (!user) return
    setChecking(true)
    setError(null)
    try {
      const r = await axios.get<{ exists: boolean }>('/api/discover/user', { params: { name: user } })
      if (r.data.exists) onConnect(user)
      else setError(`There is no ListenBrainz user called "${user}".`)
    } catch {
      setError('Could not reach ListenBrainz. Try again in a moment.')
    } finally {
      setChecking(false)
    }
  }

  return (
    <Result
      icon={<FaHeadphones size={64} />}
      title="Discover new music"
      subTitle="Enter your ListenBrainz username."
      extra={
        <Flex vertical align="center" gap="middle">
          {error && <Alert type="error" showIcon message={error} />}
          <Flex gap="small">
            <Input
              placeholder="Username"
              value={name}
              onChange={e => setName(e.target.value)}
              onPressEnter={connect}
              style={{ width: 220 }}
            />
            <Button type="primary" loading={checking} onClick={connect}>Connect</Button>
          </Flex>
        </Flex>
      }
    />
  )
}

export default ListenBrainzConnect
