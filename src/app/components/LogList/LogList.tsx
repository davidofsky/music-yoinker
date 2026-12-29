"use client";
import { memo, useEffect, useRef } from "react";
import "./LogList.css"
import { useLog } from "@/app/hooks/useLog";
import type { Log } from "@/lib/logger";

// Reused, because creating a formatter for every row is slow.
const dayFormat = new Intl.DateTimeFormat([], { weekday: 'long', day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const day = (log: Log) => dayFormat.format(new Date(log.timestamp));
const time = (log: Log) => timeFormat.format(new Date(log.timestamp));

// "[Netease] GET /search" is split, so the source can be dimmed.
const splitSource = (message = '') => message.match(/^(\[[^\]]+\])?\s*([\s\S]*)$/)!.slice(1);

// Memo: a new log shouldn't redraw the thousands of rows above it.
const LogRow = memo(function LogRow({ log, previous }: { log: Log; previous?: Log }) {
  const [source, text] = splitSource(log.message);
  return (
    <>
      {(!previous || day(log) !== day(previous)) && <div className="log-day">{day(log)}</div>}
      <div className={`log-row log-${log.level}`}>
        <span className="log-time">{time(log)}</span>
        <span className="log-level">{log.level}</span>
        <span className="log-message">
          {source && <span className="log-source">{source} </span>}
          {text}{log.err && `: ${log.err.message}`}
        </span>
      </div>
    </>
  );
});

// Scrolls along with new logs, until you scroll up to read something.
export function LogList({ sticky, onStickyChange }: { sticky: boolean; onStickyChange: (sticky: boolean) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  const lastTop = useRef(0);
  const logs = useLog();

  useEffect(() => {
    const list = listRef.current;
    if (sticky && list) list.scrollTop = list.scrollHeight;
  }, [logs, sticky]);

  const onScroll = () => {
    const list = listRef.current!;
    const scrolledUp = list.scrollTop < lastTop.current;
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 20;
    lastTop.current = list.scrollTop;

    if (atBottom) onStickyChange(true);
    else if (scrolledUp) onStickyChange(false);
    // The list grew while scrolling, for example because the page was still loading.
    else if (sticky) list.scrollTop = list.scrollHeight;
  };

  return (
    <div ref={listRef} className="log-list" onScroll={onScroll}>
      {logs.map((log, index) => <LogRow key={index} log={log} previous={logs[index - 1]} />)}
    </div>
  );
}
