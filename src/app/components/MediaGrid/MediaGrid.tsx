"use client"
import { CSSProperties, useContext, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { useRouter } from "next/navigation";
import ChromaGrid, { ChromaItem } from "@/app/reactbits/ChromaGrid";
import { OpenAlbumCtx } from "@/app/context";
import { useOpenAlbum } from "@/app/hooks/useOpenAlbum";
import { useQueue } from "@/app/hooks/useQueue";
import { useIsPlaying, usePlayer } from "@/app/hooks/usePlayer";
import { IAlbum } from "@/app/interfaces/album.interface";
import { ITrack } from "@/app/interfaces/track.interface";
import { IArtist } from "@/app/interfaces/artist.interface";

export const GRID_CONTENT_STYLE: CSSProperties = { padding: '32px 24px', display: 'flex', justifyContent: 'center' };

const GRID_CONFIG = {
  damping: 0.45,
  fadeOut: 0.6,
  ease: "power3.out" as const,
  columns: 4
};

const BORDER_COLOR = "#aaa";

const gradientFrom = (color?: string | null) =>
  color ? `linear-gradient(145deg, ${color}, #000000)` : undefined;

/**
 * Every card grid in the app goes through here, so all cards get the same behaviour:
 * click to open, a spinner while anything of theirs is in the download queue, and a
 * checkmark once it is in the library.
 */
export type MediaGridProps =
  | { kind: 'album'; items: IAlbum[] }
  | { kind: 'track'; items: ITrack[]; subtitles?: string[] }
  | { kind: 'artist'; items: IArtist[] };

const MediaGrid = (props: MediaGridProps) => {
  const [, setOpenAlbum] = useContext(OpenAlbumCtx)!;
  const { openAlbum } = useOpenAlbum();
  const queue = useQueue();
  const router = useRouter();
  const { play } = usePlayer();
  const isPlaying = useIsPlaying();

  // Ids of the grid's items that currently have tracks in the download queue.
  const downloadingIds = useMemo(() => {
    const ids = new Set<number>();
    if (props.kind === 'artist') return ids;
    const shown = new Set<number>(props.items.map(item => item.id));
    for (const track of queue) {
      const id = props.kind === 'album' ? track.album?.id : track.id;
      if (id !== undefined && shown.has(id)) ids.add(id);
    }
    return ids;
  }, [queue, props.kind, props.items]);

  // Items that were downloaded while the grid was open.
  const [downloadedIds, setDownloadedIds] = useState<Set<number>>(new Set());

  // Failed downloads leave the queue too, so ask the server whether it is in the library.
  const previousDownloading = useRef<Set<number>>(new Set());
  useEffect(() => {
    const shown =
      props.kind === 'album' ? props.items.map(a => ({ id: a.id, artist: { name: a.artists[0]?.name }, album: { title: a.title } })) :
      props.kind === 'track' ? props.items.map(t => ({ id: t.id, artist: { name: t.artist.name }, album: { title: t.album.title } })) :
      [];
    const finished = shown.filter(({ id }) => previousDownloading.current.has(id) && !downloadingIds.has(id));
    previousDownloading.current = downloadingIds;
    if (finished.length === 0) return;

    axios.post<boolean[]>('/api/discover/library', finished)
      .then(({ data }) => setDownloadedIds(prev => new Set([...prev, ...finished.filter((_, i) => data[i]).map(f => f.id)])))
      .catch(error => console.error("Library check failed:", error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [downloadingIds]);

  const isInLibrary = (item: IAlbum | ITrack) => item.isDownloaded || downloadedIds.has(item.id);

  const items: ChromaItem[] = (() => {
    switch (props.kind) {
      case 'album':
        return props.items.map(album => ({
          image: album.artwork,
          title: album.title,
          artist: album.artists[0]?.name,
          year: album.releaseDate?.split("-")[0],
          borderColor: BORDER_COLOR,
          gradient: gradientFrom(album.vibrantColor),
          isDownloaded: isInLibrary(album),
          isDownloading: !isInLibrary(album) && downloadingIds.has(album.id),
          onClick: () => openAlbum(album),
        }));
      case 'track':
        return props.items.map((track, index) => ({
          image: track.artwork,
          title: track.title,
          artist: track.artist.name,
          year: track.releaseDate?.split("-")[0],
          borderColor: BORDER_COLOR,
          gradient: gradientFrom(track.album?.vibrantColor),
          isDownloaded: isInLibrary(track),
          isDownloading: !isInLibrary(track) && downloadingIds.has(track.id),
          onPlay: () => play({ ...track, isDownloaded: isInLibrary(track) }),
          isPlaying: isPlaying(track),
          location: props.subtitles?.[index],
          onClick: () => setOpenAlbum({
            Title: track.album.title,
            Artist: track.artist.name,
            ArtistId: track.artist.id,
            Source: track.source,
            Type: "Single",
            Tracks: [track],
            ReleaseDate: track.releaseDate,
          }),
        }));
      case 'artist':
        return props.items.map(artist => ({
          image: artist.picture,
          title: artist.name,
          borderColor: BORDER_COLOR,
          gradient: "linear-gradient(145deg, #1f1f1f, #000000)",
          onClick: () => router.push(
            artist.source ? `/artist/${artist.id}?source=${artist.source}` : `/artist/${artist.id}`
          ),
        }));
    }
  })();

  return (
    <ChromaGrid
      items={items}
      damping={GRID_CONFIG.damping}
      fadeOut={GRID_CONFIG.fadeOut}
      ease={GRID_CONFIG.ease}
      columns={GRID_CONFIG.columns}
    />
  );
};

export default MediaGrid;
