"use client"
import { FaTasks } from 'react-icons/fa'
import { useQueue } from '@/app/hooks/useQueue';
import { useContext, useEffect, useState } from 'react';
import axios from 'axios';
import { Alert, App, Drawer, Flex, FloatButton, Typography } from 'antd';
import { OpenQueueCtx } from '@/app/context';
import { useGroupedQueue } from '@/app/hooks/useGroupedQueue';
import { sourceLabel } from '@/app/interfaces/source.interface';
import { QueueItemRow } from './QueueItemRow';
import { QueuedGroup } from './QueuedGroup';
import { WantedList } from './WantedList';

const { Text } = Typography;

const formatTime = (time: number) => {
  return new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const Queue = () => {
  const [openQueue, setOpenQueue] = useContext(OpenQueueCtx)!;
  const queuedTracks = useQueue();
  const { message } = App.useApp();
  const [currentDownload, setCurrentDownload] = useState<string|null>(null);
  const { groupedQueue } = useGroupedQueue(queuedTracks);

  const firstTrack = queuedTracks.find(t => !t.retryAt);

  const paused = new Map<string, number>();
  for (const track of queuedTracks) {
    if (track.retryAt) paused.set(sourceLabel(track.source), track.retryAt);
  }

  useEffect(() => {
    if (firstTrack) {
      const albumName = firstTrack.album?.title;
      setCurrentDownload(albumName ? `${firstTrack.title} - ${albumName}` : firstTrack.title);
    } else {
      setCurrentDownload(null);
    }
  }, [firstTrack]);

  const emptyText = queuedTracks.length > 0 ? "Waiting for rate limit" : "Queue is empty";

  const removeTrack = async (trackId: number) => {
    try {
      await axios.delete("/api/track", { params: { id: trackId } });
    } catch (err) {
      console.error('Failed to remove track:', err);
      message.error('Could not remove this song from the queue.');
    }
  }

  const renderQueueItem = (group: typeof groupedQueue[number]) => {
    if (group.type === 'album') {
      return (
        <QueuedGroup
          key={`album-${group.albumId}`}
          title={group.albumName}
          tracks={group.tracks}
          currentTrack={firstTrack}
          onRemoveTrack={removeTrack}
        />
      );
    } else {
      const track = group.tracks[0];
      return (
        <QueueItemRow
          key={track.id}
          track={track}
          isDownloading={track === firstTrack}
          onRemove={removeTrack}
        />
      );
    }
  }

  return (
    <>
      <Drawer
        title={`Download queue ${queuedTracks.length > 0 ? `(${queuedTracks.length} remaining)` : ''}`}
        open={openQueue}
        onClose={() => setOpenQueue(false)}
      >
        <Flex vertical gap="small">
          {[...paused].map(([label, retryAt]) => (
            <Alert
              key={label}
              type="warning"
              showIcon
              title={`${label} is rate limited, continues at ${formatTime(retryAt)}`}
            />
          ))}
          {queuedTracks.length === 0 ? (
            <Text type="secondary">Queue is empty</Text>
          ) : (
            groupedQueue.map(renderQueueItem)
          )}
          {openQueue && <WantedList />}
        </Flex>
      </Drawer>
      <FloatButton
        icon={<FaTasks />}
        tooltip={currentDownload ?? emptyText}
        shape="square"
        onClick={() => setOpenQueue(true)}
        badge={{ count: queuedTracks.length, overflowCount: 99 }}
      />
    </>
  )
}

export default Queue;
