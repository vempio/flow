/// <reference lib="webworker" />
// One live-update connection for every viewer tab of this origin. Browsers allow only six HTTP/1.1
// connections per server, and an event stream holds one open for good, so with a stream per tab the
// seventh tab hung. The tabs connect to this shared worker instead, which holds the single stream.
export type EventsMessage = { kind: "open" } | { kind: "error" } | { kind: "message"; data: string };

declare const self: SharedWorkerGlobalScope;

const ports = new Set<MessagePort>();
let es: EventSource | null = null;
let last: EventsMessage | null = null; // the connection state, told to tabs that join later

function send(msg: EventsMessage) {
  if (msg.kind !== "message") last = msg;
  ports.forEach((p) => p.postMessage(msg));
}

self.onconnect = (e) => {
  const port = e.ports[0];
  ports.add(port);
  port.onmessage = (m) => {
    if (m.data === "bye") ports.delete(port);
  };
  if (!es) {
    es = new EventSource("/api/events");
    es.onopen = () => send({ kind: "open" });
    es.onerror = () => send({ kind: "error" });
    es.onmessage = (ev) => send({ kind: "message", data: ev.data });
  } else if (last) port.postMessage(last);
  port.start();
};
