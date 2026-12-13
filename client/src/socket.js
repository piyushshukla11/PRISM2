import { io } from 'socket.io-client';

let socket = null;

/** One Socket.io connection for the whole app (alerts, live review events, survey summaries). */
export function getSocket() {
  if (!socket) {
    socket = io({ path: '/socket.io', withCredentials: true });
  }
  return socket;
}

/** Subscribe to an event; returns the unsubscribe function (use as a useEffect cleanup). */
export function onSocket(event, handler) {
  const s = getSocket();
  s.on(event, handler);
  return () => s.off(event, handler);
}
