import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRoom, getClientId, pendingDecision, focusIds, locate, statusLabel, CANVAS_PORT } from './lib/room.js';
import { MicCapture } from './lib/mic.js';
import { Ear, EarOff, Mark, Mic, MicOff, Sliders, Target } from './icons.jsx';

const MODES = {
  majority: 'Majority vote',
  anyone: 'Anyone approves',
  host: 'Host approves',
  auto: 'No approval',
};

export default function App() {
  const [session, setSession] = useState(null);
  const enter = (s) => {
    setSession(s);
    window.helper.setSession(s);
  };
  return session ? <Room session={session} /> : <Lobby onEnter={enter} />;
}

// ---------------------------------------------------------------- lobby

function Lobby({ onEnter }) {
  const [name, setName] = useState(localStorage.getItem('hh.name') ?? '');
  const [mode, setMode] = useState(localStorage.getItem('hh.lobbyMode') ?? 'host');
  const [anthropicKey, setAnthropicKey] = useState('');
  const [elevenlabsKey, setElevenlabsKey] = useState('');
  const [model, setModel] = useState('');
  const [awsRegion, setAwsRegion] = useState('');
  const [address, setAddress] = useState(localStorage.getItem('hh.lastHost') ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [configured, setConfigured] = useState({});

  useEffect(() => {
    window.helper.getConfig().then((c) => {
      setConfigured({ elevenlabs: !!c.elevenlabsKey });
      setAnthropicKey(c.anthropicKey);
      setElevenlabsKey(c.elevenlabsKey);
      setModel(c.model);
      setAwsRegion(c.awsRegion);
    });
  }, []);

  const pick = (m) => {
    setMode(m);
    setError('');
    localStorage.setItem('hh.lobbyMode', m);
  };

  const base = () => {
    const n = name.trim() || 'Anonymous';
    localStorage.setItem('hh.name', n);
    return { name: n, clientId: getClientId() };
  };

  const host = async () => {
    setBusy(true);
    setError('');
    const res = await window.helper.startHost({ anthropicKey, elevenlabsKey, model, awsRegion });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onEnter({ ...base(), address: '127.0.0.1', lanAddress: res.address, hostToken: res.hostToken });
  };

  const join = () => {
    const a = address.trim();
    if (!a) return setError('Enter the address shown in the host’s app.');
    localStorage.setItem('hh.lastHost', a);
    onEnter({ ...base(), address: a });
  };

  const submit = (e) => {
    e.preventDefault();
    mode === 'host' ? host() : join();
  };

  return (
    <div className="lobby">
      <div className="drag-strip" />
      <form className="lobby-inner" onSubmit={submit}>
        <Mark size={36} />
        <h1>Hackathon Helper</h1>
        <p className="lede">Talk through your idea. It listens, takes notes, and sketches on a shared board.</p>

        <label className="field">
          <span>Your name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Sam" autoFocus />
        </label>

        <div className="segmented">
          <button type="button" className={mode === 'host' ? 'on' : ''} onClick={() => pick('host')}>
            Start a room
          </button>
          <button type="button" className={mode === 'join' ? 'on' : ''} onClick={() => pick('join')}>
            Join a room
          </button>
        </div>

        {mode === 'host' ? (
          <>
            <p className="hint">The canvas, transcription and agent run on this Mac. Teammates on the same Wi-Fi join you.</p>
            {(configured.elevenlabs === false || advanced) && (
              <label className="field">
                <span>ElevenLabs key{configured.elevenlabs === false && <em> needed for live transcription</em>}</span>
                <input type="password" value={elevenlabsKey} onChange={(e) => setElevenlabsKey(e.target.value)} />
              </label>
            )}
            {advanced && (
              <label className="field">
                <span>Anthropic key</span>
                <input type="password" value={anthropicKey} onChange={(e) => setAnthropicKey(e.target.value)} placeholder={`blank uses AWS Bedrock (${awsRegion})`} />
              </label>
            )}
            <button className="primary wide" disabled={busy}>
              {busy ? 'Starting…' : 'Start room'}
            </button>
            {!advanced && (
              <button type="button" className="link" onClick={() => setAdvanced(true)}>
                Advanced
              </button>
            )}
          </>
        ) : (
          <>
            <p className="hint">No keys needed. Use the address shown in the host’s top bar.</p>
            <label className="field">
              <span>Host address</span>
              <input className="mono" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="192.168.1.20" />
            </label>
            <button className="primary wide">Join</button>
          </>
        )}
        {error && <div className="error">{error}</div>}
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- room

function Room({ session }) {
  const { state, live, connected, send, sendBinary } = useRoom(session);
  const [micOn, setMicOn] = useState(false);
  const [tab, setTab] = useState('transcript');
  const micRef = useRef(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const toggleMic = async () => {
    if (micRef.current) {
      micRef.current.stop();
      micRef.current = null;
      send({ type: 'mic_stop' });
      window.helper.sendMicLevel(0);
      setMicOn(false);
      return;
    }
    const mic = new MicCapture();
    try {
      send({ type: 'mic_start' });
      await mic.start({ onChunk: sendBinary, onLevel: (l) => window.helper.sendMicLevel(l) });
      micRef.current = mic;
      setMicOn(true);
    } catch (e) {
      send({ type: 'mic_stop' });
      alert(`Could not start the microphone: ${e.message}`);
    }
  };
  const toggleMicRef = useRef(toggleMic);
  toggleMicRef.current = toggleMic;

  useEffect(
    () =>
      window.helper.onShortcut((action) => {
        if (action === 'toggle-mic') return toggleMicRef.current();
        const d = pendingDecision(stateRef.current);
        if (!d) return;
        if (action === 'approve-latest') send(d.approve);
        if (action === 'reject-latest') send(d.reject());
      }),
    [send],
  );
  useEffect(() => () => micRef.current?.stop(), []);

  if (!state) {
    return <div className="center muted">{connected ? 'Loading room…' : `Connecting to ${session.address}…`}</div>;
  }

  const me = state.participants[session.clientId];
  const isHost = state.hostClientId === session.clientId;
  const participants = Object.values(state.participants).filter((p) => p.connected);
  const anyMic = participants.some((p) => p.micOn);
  const findTitle = state.draft
    ? 'Show the live draft. Only your view moves.'
    : state.agentFocus
      ? `Show “${state.agentFocus.label}”. Only your view moves.`
      : 'Nothing drawn yet';

  return (
    <div className="room">
      <header className="topbar">
        <div className="title">
          <Mark size={18} />
          <strong>{state.notes.title || 'Untitled idea'}</strong>
          <span className={`status status-${state.agentStatus} ${anyMic ? '' : 'status-off'}`}>
            <i />
            {statusLabel(state.agentStatus, anyMic)}
          </span>
        </div>
        <div className="topbar-right">
          {isHost && session.lanAddress && (
            <span className="join-at" title="Teammates enter this under Join a room">
              Join <code>{session.lanAddress}</code>
            </span>
          )}
          <div className="avatars">
            {participants.map((p) => (
              <span key={p.id} className={`avatar ${p.micOn ? 'mic' : ''}`} title={`${p.name}${p.isHost ? ' (host)' : ''}${p.micOn ? ', mic on' : ''}`}>
                {p.name.slice(0, 1).toUpperCase()}
              </span>
            ))}
          </div>
          <button className="ghost" disabled={!focusIds(state).length} onClick={() => locate(state)} title={findTitle}>
            <Target size={15} /> Find
          </button>
          {isHost ? (
            <HostSettings state={state} send={send} />
          ) : (
            <span className="meta">{MODES[state.approvalMode]}</span>
          )}
          <button className={`mic-btn ${micOn ? 'on' : ''}`} onClick={toggleMic} title="⌘⇧L">
            {micOn ? <Mic size={15} /> : <MicOff size={15} />}
            {micOn ? 'Listening' : 'Mic off'}
          </button>
        </div>
      </header>

      <div className="body">
        <iframe className="canvas" src={`http://${session.address}:${CANVAS_PORT}`} title="Shared whiteboard" />
        <aside className="sidebar">
          <DraftCard state={state} me={me} isHost={isHost} send={send} />
          {state.working && (
            <div className="working">
              <span className="label live">
                <i /> Editing the board
              </span>
              {state.working}
            </div>
          )}
          <nav className="tabs">
            {['transcript', 'notes', 'activity'].map((t) => (
              <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </nav>
          <div className="tab-body">
            {tab === 'transcript' && <Transcript state={state} live={live} send={send} />}
            {tab === 'notes' && <Notes notes={state.notes} send={send} />}
            {tab === 'activity' && <Activity items={state.activity} />}
          </div>
          <Composer send={send} />
        </aside>
      </div>
    </div>
  );
}

function HostSettings({ state, send }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && ref.current.removeAttribute('open');
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  return (
    <details className="menu" ref={ref}>
      <summary className="ghost" title="Room settings">
        <Sliders size={15} />
      </summary>
      <div className="menu-panel">
        <div className="menu-label">Approval</div>
        {Object.entries(MODES).map(([k, v]) => (
          <label key={k} className="radio">
            <input type="radio" checked={state.approvalMode === k} onChange={() => send({ type: 'set_mode', mode: k })} />
            {v}
          </label>
        ))}
        <div className="menu-sep" />
        <label className="switch">
          <span>
            Live draft
            <small>Sketch the conversation as it happens</small>
          </span>
          <input type="checkbox" checked={state.drafting} onChange={(e) => send({ type: 'set_drafting', value: e.target.checked })} />
        </label>
        <label className={`switch ${state.approvalMode === 'auto' ? 'disabled' : ''}`}>
          <span>
            Direct requests skip the vote
            <small>“Helper, …” runs straight away</small>
          </span>
          <input
            type="checkbox"
            disabled={state.approvalMode === 'auto'}
            checked={state.directSkipsApproval}
            onChange={(e) => send({ type: 'set_direct_skip', value: e.target.checked })}
          />
        </label>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- decisions

function Tally({ votes }) {
  const ups = Object.values(votes).filter((v) => v === 'up').length;
  const downs = Object.values(votes).filter((v) => v === 'down').length;
  return (
    <span className="votes">
      {ups} yes · {downs} no
    </span>
  );
}

function DecisionActions({ canVote, myVote, approveLabel, rejectLabel, onApprove, onReject, placeholder, children }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const reject = () => {
    onReject(reason);
    setRejecting(false);
    setReason('');
  };
  if (!canVote) return <div className="actions"><span className="muted small">Waiting for the host</span>{children}</div>;
  if (rejecting) {
    return (
      <div className="actions">
        <input
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') reject();
            if (e.key === 'Escape') setRejecting(false);
          }}
          placeholder={placeholder}
        />
        <button onClick={reject}>{rejectLabel}</button>
      </div>
    );
  }
  return (
    <div className="actions">
      <button className={`primary ${myVote === 'up' ? 'voted' : ''}`} onClick={onApprove}>
        {approveLabel}
      </button>
      <button className={myVote === 'down' ? 'voted' : ''} onClick={() => setRejecting(true)}>
        {rejectLabel}
      </button>
      {children}
    </div>
  );
}

function DraftCard({ state, me, isHost, send }) {
  const d = state.draft;
  if (!d) {
    if (!state.drafting) return null;
    return (
      <div className="draft-idle">
        <span className="label">Live draft</span>
        Sketches appear on the board as you talk.
      </div>
    );
  }
  return (
    <div className="card draft">
      <div className="card-head">
        <span className="label live">
          <i /> Live draft
        </span>
        <strong>{d.title}</strong>
      </div>
      <p className="plan">
        {d.nodeCount} boxes, {d.edgeCount} links{state.drafting ? '. Updates as you talk.' : '. Paused.'}
      </p>
      <DecisionActions
        canVote={state.approvalMode !== 'host' || isHost}
        myVote={d.votes[me?.id]}
        approveLabel="Keep"
        rejectLabel="Discard"
        placeholder="Why? (optional)"
        onApprove={() => send({ type: 'vote_draft', vote: 'up' })}
        onReject={(reason) => send({ type: 'vote_draft', vote: 'down', reason })}
      >
        <button className="ghost icon" onClick={() => window.helper.locate(d.ids)} title="Show on the board">
          <Target size={15} />
        </button>
        {state.approvalMode === 'majority' && <Tally votes={d.votes} />}
      </DecisionActions>
    </div>
  );
}

// ---------------------------------------------------------------- transcript

function Transcript({ state, live, send }) {
  const endRef = useRef(null);
  const liveLines = Object.values(live).filter(Boolean);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [state.transcript.length, liveLines.map((l) => l.text).join()]);

  if (!state.transcript.length && !liveLines.length) {
    return (
      <div className="empty">
        Turn the mic on and talk through your idea. Start a sentence with <q>Helper</q> to give it an instruction.
      </div>
    );
  }
  const ignored = (key) => state.speakers[key]?.ignored;
  return (
    <>
      <Voices state={state} send={send} />
      <div className="transcript">
        {state.transcript.map((u) => (
          <div key={u.id} className={`line ${ignored(u.speaker) ? 'ignored' : ''}`}>
            <SpeakerChip speaker={state.speakers[u.speaker]} send={send} />
            <p className={u.source === 'typed' ? 'typed' : ''}>{u.text}</p>
          </div>
        ))}
        {liveLines.map((l, i) => (
          <div key={`live-${i}`} className={`line live ${ignored(l.speaker) ? 'ignored' : ''}`}>
            <SpeakerChip speaker={state.speakers[l.speaker]} send={send} />
            <p>{l.text}</p>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </>
  );
}

function Voices({ state, send }) {
  const voices = Object.values(state.speakers).filter((s) => !s.typed);
  if (!voices.length) return null;
  const filtering = state.newVoices === 'ignore' || voices.some((v) => v.ignored);
  return (
    <div className="voices">
      <div className="voices-head">
        <span className="label">Voices</span>
        {filtering && (
          <button className="ghost small" onClick={() => send({ type: 'listen_all' })}>
            Listen to everyone
          </button>
        )}
      </div>
      {voices.map((v) => (
        <div key={v.key} className={`voice ${v.ignored ? 'off' : ''}`}>
          <SpeakerChip speaker={v} send={send} />
          <span className="voice-mic">{v.micOf}’s mic</span>
          <button className="ghost small only" onClick={() => send({ type: 'listen_only', key: v.key })} title="Mute every other voice, including new ones">
            Only
          </button>
          <button
            className="ghost icon"
            onClick={() => send({ type: 'set_speaker_ignored', key: v.key, ignored: !v.ignored })}
            title={v.ignored ? 'Helper ignores this voice. Click to listen.' : 'Helper listens to this voice. Click to ignore.'}
          >
            {v.ignored ? <EarOff size={15} /> : <Ear size={15} />}
          </button>
        </div>
      ))}
      {state.newVoices === 'ignore' && <div className="voices-note">New voices start muted.</div>}
    </div>
  );
}

function SpeakerChip({ speaker, send }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  if (!speaker) return <span className="speaker">…</span>;
  if (editing) {
    const done = () => {
      if (value.trim()) send({ type: 'rename_speaker', key: speaker.key, name: value });
      setEditing(false);
    };
    return (
      <input
        className="speaker-edit"
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => e.key === 'Enter' && done()}
      />
    );
  }
  return (
    <span
      className="speaker"
      title={speaker.typed ? 'Typed message' : `Heard on ${speaker.micOf}'s mic. Click to rename.`}
      onClick={() => {
        if (speaker.typed) return;
        setValue(speaker.name);
        setEditing(true);
      }}
    >
      <i style={{ background: speaker.color }} />
      {speaker.name}
    </span>
  );
}

// ---------------------------------------------------------------- notes

function notesToMarkdown(n) {
  const list = (items) => items.map((i) => `- ${i}`).join('\n') || '- (none)';
  return [
    `# ${n.title || 'Untitled idea'}`,
    n.pitch,
    `## Decisions\n${list(n.decisions)}`,
    `## Tasks\n${n.tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.text}${t.owner ? ` (@${t.owner})` : ''}`).join('\n') || '- (none)'}`,
    `## Open questions\n${list(n.open_questions)}`,
  ].join('\n\n');
}

function Notes({ notes, send }) {
  const [copied, setCopied] = useState(false);
  const empty = !notes.title && !notes.pitch && !notes.decisions.length && !notes.tasks.length;
  if (empty) return <div className="empty">Notes fill in as Helper hears the conversation.</div>;
  return (
    <div className="notes">
      <div className="notes-head">
        <h3>{notes.title || 'Untitled idea'}</h3>
        <button
          className="ghost small"
          onClick={() => {
            navigator.clipboard.writeText(notesToMarkdown(notes));
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? 'Copied' : 'Copy as Markdown'}
        </button>
      </div>
      {notes.pitch && <p className="pitch">{notes.pitch}</p>}
      <Section title="Decisions" items={notes.decisions} />
      {!!notes.tasks.length && (
        <section>
          <h4>Tasks</h4>
          {notes.tasks.map((t, i) => (
            <label key={i} className={`task ${t.done ? 'done' : ''}`}>
              <input type="checkbox" checked={!!t.done} onChange={() => send({ type: 'toggle_task', index: i })} />
              <span>{t.text}</span>
              {t.owner && <em>{t.owner}</em>}
            </label>
          ))}
        </section>
      )}
      <Section title="Open questions" items={notes.open_questions} />
    </div>
  );
}

function Section({ title, items }) {
  if (!items?.length) return null;
  return (
    <section>
      <h4>{title}</h4>
      <ul>
        {items.map((d, i) => (
          <li key={i}>{d}</li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- activity & composer

function Activity({ items }) {
  const sorted = useMemo(() => [...items].reverse(), [items]);
  return (
    <div className="activity">
      {sorted.map((a) => (
        <div key={a.id} className={`act act-${a.kind}`}>
          <time>{new Date(a.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
          <span>{a.text}</span>
        </div>
      ))}
    </div>
  );
}

function Composer({ send }) {
  const [text, setText] = useState('');
  const submit = () => {
    if (!text.trim()) return;
    send({ type: 'say', text });
    setText('');
  };
  return (
    <div className="composer">
      <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="Message Helper" />
      <button className="ghost" onClick={() => send({ type: 'trigger' })} title="Have Helper process the conversation now">
        Catch up
      </button>
    </div>
  );
}
