"use client";
import { Fragment, useEffect, useRef } from "react";
import "./LogList.css"
import { useLog } from "@/app/hooks/useLog";
import type { Log } from "@/lib/logger";

const day = (log: Log) => new Date(log.timestamp).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
const time = (log: Log) => new Date(log.timestamp).toLocaleTimeString([], { hour12: false });

// "[Netease] GET /search" is split, so the source can be dimmed.
const splitSource = (message = '') => message.match(/^(\[[^\]]+\])?\s*([\s\S]*)$/)!.slice(1);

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
      {logs.map((log, index) => {
        const [source, text] = splitSource(log.message);
        return (
          <Fragment key={index}>
            {(index === 0 || day(log) !== day(logs[index - 1])) && <div className="log-day">{day(log)}</div>}
            <div className={`log-row log-${log.level}`}>
              <span className="log-time">{time(log)}</span>
              <span className="log-level">{log.level}</span>
              <span className="log-message">
                {source && <span className="log-source">{source} </span>}
                {text}{log.err && `: ${log.err.message}`}
              </span>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
