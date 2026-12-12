import { useEffect, useRef, useState, useCallback } from 'react';

export const ROOM_PORT = 4646;
export const CANVAS_PORT = 3737;

export function getClientId() {
  let id = localStorage.getItem('hh.clientId');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('hh.clientId', id);
  }
  return id;
}

export function useRoom(session, { aux = false } = {}) {
  const [state, setState] = useState(null);
  const [live, setLive] = useState({});
  const [connected, setConnected] = useState(false);
  const wsRef = useRef(null);

  useEffect(() => {
    if (!session) return;
    let closed = false;
    let retry;

    const connect = () => {
      const ws = new WebSocket(`ws://${session.address}:${ROOM_PORT}`);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;
      ws.onopen = () => {
        setConnected(true);
        ws.send(
          JSON.stringify({
            type: 'hello',
            clientId: session.clientId,
            name: session.name,
            hostToken: session.hostToken,
            aux,
          }),
        );
      };
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === 'state') setState(msg.state);
        else if (msg.type === 'live') {
          setLive((prev) => ({ ...prev, [msg.clientId]: msg.text ? { speaker: msg.speaker, text: msg.text } : null }));
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(connect, 1000);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      wsRef.current?.close();
    };
  }, [session?.address, session?.clientId, aux]);

  const send = useCallback((msg) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const sendBinary = useCallback((buf) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(buf);
  }, []);

  return { state, live, connected, send, sendBinary };
}

export function statusLabel(status, anyMic) {
  if (status === 'thinking') return 'Thinking…';
  if (status === 'drawing') return 'Drawing…';
  return anyMic ? 'Listening' : 'Mic off';
}

export function latestPending(state) {
  return state?.proposals.filter((p) => p.status === 'pending').at(-1) ?? null;
}

/** What ⌘⇧Y / ⌘⇧N and the pill act on: the newest pending request, otherwise the live draft. */
export function pendingDecision(state) {
  const p = latestPending(state);
  if (p) {
    return {
      kind: 'proposal',
      title: p.title,
      detail: p.plan,
      votes: p.votes,
      approve: { type: 'vote', proposalId: p.id, vote: 'up' },
      reject: (reason) => ({ type: 'vote', proposalId: p.id, vote: 'down', reason }),
    };
  }
  const d = state?.draft;
  if (d) {
    return {
      kind: 'draft',
      title: d.title,
      detail: `${d.nodeCount} boxes, ${d.edgeCount} links`,
      votes: d.votes,
      approve: { type: 'vote_draft', vote: 'up' },
      reject: (reason) => ({ type: 'vote_draft', vote: 'down', reason }),
    };
  }
  return null;
}

/** Element ids to zoom to for "Find": the live draft wins, then whatever Helper touched last. */
export function focusIds(state) {
  if (state?.draft?.ids?.length) return state.draft.ids;
  return state?.agentFocus?.ids ?? [];
}

export function locate(state) {
  const ids = focusIds(state);
  if (ids.length) window.helper.locate(ids);
}
