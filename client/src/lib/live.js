import { useEffect, useRef, useState } from 'react';
import { getPlant, getToken } from './api.js';

/**
 * Listens to the server's live stream (new readings, alerts, AI results) and calls onEvent({ type, data }).
 * Reconnects by itself. Returns true while connected.
 */
export function useLiveStream(onEvent) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let stopped = false;
    let ctrl;
    let delay = 1000;

    const dispatch = (block) => {
      let type = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) type = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (type === 'hello') return;
      try { handler.current({ type, data: data ? JSON.parse(data) : {} }); } catch { /* ignore a bad event */ }
    };

    const run = async () => {
      while (!stopped) {
        ctrl = new AbortController();
        try {
          const headers = { Authorization: `Bearer ${getToken()}`, Accept: 'text/event-stream' };
          if (getPlant()) headers['X-Plant-Id'] = getPlant();
          const res = await fetch('/api/live/stream', { headers, signal: ctrl.signal });
          if (res.status === 401) { window.dispatchEvent(new Event('petrel:signed-out')); return; }
          if (!res.ok || !res.body) throw new Error('stream unavailable');
          setConnected(true);
          delay = 1000;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let i;
            while ((i = buffer.indexOf('\n\n')) !== -1) {
              dispatch(buffer.slice(0, i));
              buffer = buffer.slice(i + 2);
            }
          }
        } catch { /* fall through to reconnect */ }
        if (stopped) return;
        setConnected(false);
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(delay * 2, 10000);
      }
    };
    run();
    return () => { stopped = true; ctrl?.abort(); };
  }, []);

  return connected;
}

/** Runs fn at most once per `ms` after the last call (events arrive in bursts). */
export function useDebounced(fn, ms = 2000) {
  const ref = useRef(fn);
  ref.current = fn;
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  return () => { clearTimeout(timer.current); timer.current = setTimeout(() => ref.current(), ms); };
}
