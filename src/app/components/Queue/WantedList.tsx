import { useCallback, useEffect, useState } from 'react';
import { FaTrash } from 'react-icons/fa';
import axios from 'axios';
import { App, Button, Card, Flex, Tooltip, Typography } from 'antd';
import { useQueue } from '@/app/hooks/useQueue';
import { IWantedTrack } from '@/app/interfaces/wanted.interface';

const { Text } = Typography;

const nextAttempt = (time: number | null, lossyFile?: string) => {
  if (time === null) return 'Not tried again automatically';
  const date = new Date(Math.max(time, Date.now()));
  const day = date.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  if (lossyFile) return `Have MP3, next FLAC check ${day}`;
  return `Next try ${day}`;
}

export function WantedList() {
  const queue = useQueue();
  const { message } = App.useApp();
  const [wanted, setWanted] = useState<IWantedTrack[]>([]);

  const update = useCallback(async (request: Promise<{ data: IWantedTrack[] }>) => {
    try {
      setWanted((await request).data);
    } catch (err) {
      console.error('Failed to update the wanted list:', err);
      message.error({ content: 'Could not update the wanted list.', key: 'wanted' });
    }
  }, [message]);

  useEffect(() => {
    update(axios.get('/api/wanted'));
  }, [queue, update]);

  if (wanted.length === 0) return null;

  return (
    <Card
      size="small"
      title={`Wanted (${wanted.length})`}
      extra={<Button size="small" onClick={() => update(axios.post('/api/wanted'))}>Retry all</Button>}
    >
      <Flex vertical gap="small">
        <Text type="secondary">These tracks failed or are only an MP3, and will be retried later.</Text>
        {wanted.map(({ track, error, nextAttemptAt, lossyFile }) => {
          const key = `${track.source ?? 'tidal'}:${track.id}`;
          return (
            <Flex key={key} align="center" gap="small">
              <Tooltip title={error}>
                <Flex vertical style={{ flex: 1, minWidth: 0 }}>
                  <Text ellipsis>{track.artist.name} - {track.title}</Text>
                  <Text type="secondary" style={{ fontSize: 12 }}>{nextAttempt(nextAttemptAt, lossyFile)}</Text>
                </Flex>
              </Tooltip>
              <FaTrash
                style={{ cursor: 'pointer', flexShrink: 0 }}
                onClick={() => update(axios.delete('/api/wanted', { params: { key } }))}
              />
            </Flex>
          );
        })}
      </Flex>
    </Card>
  );
}
