import React, { useEffect, useState } from 'react';
import { useRoom, pendingDecision, focusIds, locate, statusLabel } from './lib/room.js';
import { Expand, MicOff, Target } from './icons.jsx';

const BARS = 5;

export default function Pill() {
  const [session, setSession] = useState(null);
  const [level, setLevel] = useState(0);

  useEffect(() => {
    window.helper.getSession().then((s) => s && setSession(s));
    const offSession = window.helper.onSession(setSession);
    const offLevel = window.helper.onMicLevel(setLevel);
    return () => {
      offSession();
      offLevel();
    };
  }, []);

  const { state, live, send } = useRoom(session, { aux: true });
  const decision = pendingDecision(state);

  useEffect(() => {
    window.helper.setPillSize(decision ? 168 : 64);
  }, [!!decision]);

  if (!state) return null;

  const me = state.participants[session.clientId];
  const micOn = !!me?.micOn;
  const heard = (u) => u && !state.speakers[u.speaker]?.ignored;
  const caption = Object.values(live).filter(heard).at(-1);
  const lastLine = state.transcript.filter(heard).at(-1);
  const lastActivity = state.activity.at(-1);
  const anyMic = Object.values(state.participants).some((p) => p.connected && p.micOn);
  const busy = state.agentStatus !== 'idle';
  const text = caption
    ? `${state.speakers[caption.speaker]?.name ?? ''}: ${caption.text}`
    : busy
      ? lastActivity?.text
      : lastLine
        ? `${state.speakers[lastLine.speaker]?.name}: ${lastLine.text}`
        : micOn
          ? 'Listening. Say “Helper, …” to instruct.'
          : 'Mic off';
  const canVote = state.approvalMode !== 'host' || state.hostClientId === session.clientId;
  const myVote = decision?.votes[me?.id];
  const isDraft = decision?.kind === 'draft';

  return (
    <div className="pill-wrap">
      {decision && (
        <div className="pill-card">
          <div className="pill-card-kind">{isDraft ? 'Live draft' : 'Needs approval'}</div>
          <div className="pill-card-title">{decision.title}</div>
          <div className="pill-card-plan">{decision.detail}</div>
          <div className="pill-card-actions">
            {canVote ? (
              <>
                <button className={`primary ${myVote === 'up' ? 'voted' : ''}`} onClick={() => send(decision.approve)}>
                  {isDraft ? 'Keep' : 'Approve'} <kbd>⌘⇧Y</kbd>
                </button>
                <button className={myVote === 'down' ? 'voted' : ''} onClick={() => send(decision.reject())}>
                  {isDraft ? 'Discard' : 'Reject'} <kbd>⌘⇧N</kbd>
                </button>
              </>
            ) : (
              <span className="dim">Waiting for the host</span>
            )}
            {isDraft && (
              <button className="pill-icon" onClick={() => locate(state)} title="Show on the board">
                <Target size={14} />
              </button>
            )}
          </div>
        </div>
      )}
      <div className="pill">
        <button className={`pill-mic ${micOn ? 'on' : ''}`} onClick={() => window.helper.toggleMic()} title={micOn ? 'Mute (⌘⇧L)' : 'Start listening (⌘⇧L)'}>
          {micOn ? (
            <span className="bars">
              {Array.from({ length: BARS }, (_, i) => (
                <i key={i} style={{ height: `${4 + level * 16 * (1 - Math.abs(i - 2) / 3)}px` }} />
              ))}
            </span>
          ) : (
            <MicOff size={15} />
          )}
        </button>
        <div className={`pill-text ${micOn || busy || caption ? '' : 'dim'}`}>{text}</div>
        {busy && <span className="pill-busy">{statusLabel(state.agentStatus, anyMic)}</span>}
        <button className="pill-icon" disabled={!focusIds(state).length} onClick={() => locate(state)} title="Find what Helper is working on">
          <Target size={14} />
        </button>
        <button className="pill-icon" onClick={() => window.helper.showMain()} title="Open Hackathon Helper">
          <Expand size={14} />
        </button>
      </div>
    </div>
  );
}
