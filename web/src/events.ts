import type { EventsMessage } from "./events.worker";

type Handlers = { onOpen: () => void; onError: () => void; onMessage: (data: string) => void };

/**
 * Subscribes to the server's live updates through the worker all tabs share, so any number of tabs
 * holds one connection. Where shared workers are missing (some mobile browsers) each tab opens its own
 * stream. Returns the unsubscribe function.
 */
export function subscribeEvents({ onOpen, onError, onMessage }: Handlers): () => void {
  if (typeof SharedWorker === "undefined") {
    const es = new EventSource("/api/events");
    es.onopen = onOpen;
    es.onerror = onError;
    es.onmessage = (e) => onMessage(e.data);
    return () => es.close();
  }
  const port = new SharedWorker(new URL("./events.worker.ts", import.meta.url), { type: "module", name: "flow-events" }).port;
  port.onmessage = (e: MessageEvent<EventsMessage>) => {
    const m = e.data;
    if (m.kind === "open") onOpen();
    else if (m.kind === "error") onError();
    else onMessage(m.data);
  };
  port.start();
  // A closed tab can't say goodbye; its port stays in the worker's list, where posting to it does nothing.
  return () => {
    port.postMessage("bye");
    port.close();
  };
}
