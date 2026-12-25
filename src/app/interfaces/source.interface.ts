export type MusicSource = 'tidal' | 'qobuz' | 'netease';

const SOURCE_LABELS: Record<MusicSource, string> = {
  tidal: 'Tidal',
  qobuz: 'Qobuz',
  netease: 'NetEase',
};

// Tidal results don't always carry a source, so that is the default.
export const sourceLabel = (source?: MusicSource): string => SOURCE_LABELS[source ?? 'tidal'];
