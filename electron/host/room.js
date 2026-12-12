import { WebSocketServer } from 'ws';
import { randomUUID } from 'node:crypto';
import { ScribeStream } from './elevenlabs.js';

const SPEAKER_COLORS = ['#e8590c', '#1971c2', '#2f9e44', '#9c36b5', '#c2255c', '#0c8599', '#f08c00', '#5f3dc4'];
const APPROVAL_MODES = ['host', 'anyone', 'majority', 'auto'];

export const emptyNotes = () => ({
  title: '',
  pitch: '',
  decisions: [],
  tasks: [],
  open_questions: [],
});

export class Room {
  constructor({ port, hostToken, elevenlabsKey }) {
    this.hostToken = hostToken;
    this.elevenlabsKey = elevenlabsKey;
    this.sockets = new Map(); // ws -> { clientId, aux }
    this.streams = new Map(); // clientId -> ScribeStream
    this.listeners = { utterance: [], proposalApproved: [], trigger: [], draftDecision: [] };
    this.state = {
      approvalMode: 'majority',
      directSkipsApproval: true,
      drafting: true,
      draft: null,
      draftHistory: [],
      newVoices: 'listen',
      working: null,
      agentFocus: null,
      hostClientId: null,
      participants: {},
      speakers: {},
      transcript: [],
      notes: emptyNotes(),
      proposals: [],
      activity: [],
      agentStatus: 'idle',
    };
    this.wss = new WebSocketServer({ port, host: '0.0.0.0' });
    this.wss.on('connection', (ws) => this.#onConnection(ws));
  }

  on(event, fn) {
    this.listeners[event].push(fn);
  }

  #emit(event, ...args) {
    for (const fn of this.listeners[event]) fn(...args);
  }

  // ---------- broadcasting ----------

  changed() {
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.#broadcast({ type: 'state', state: this.state });
    }, 80);
  }

  #broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const ws of this.sockets.keys()) if (ws.readyState === ws.OPEN) ws.send(data);
  }

  log(kind, text) {
    this.state.activity.push({ id: randomUUID(), ts: Date.now(), kind, text });
    if (this.state.activity.length > 200) this.state.activity.shift();
    this.changed();
  }

  setAgentStatus(status) {
    this.state.agentStatus = status;
    this.changed();
  }

  connectedCount() {
    return Object.values(this.state.participants).filter((p) => p.connected).length;
  }

  // ---------- speakers & transcript ----------

  #speakerKey(clientId, speakerId) {
    const key = `${clientId}:${speakerId}`;
    if (!this.state.speakers[key]) {
      const n = Object.keys(this.state.speakers).length;
      this.state.speakers[key] = {
        key,
        name: `Speaker ${String.fromCharCode(65 + (n % 26))}`,
        color: SPEAKER_COLORS[n % SPEAKER_COLORS.length],
        micOf: this.state.participants[clientId]?.name ?? 'unknown',
        ignored: this.state.newVoices === 'ignore',
      };
      if (this.state.newVoices === 'ignore') this.log('voices', `New voice ${this.state.speakers[key].name} detected (muted)`);
    }
    return key;
  }

  /** Voices Helper is told to tune out stay in the transcript but never reach the agent. */
  isIgnored(key) {
    return !!this.state.speakers[key]?.ignored;
  }

  heard(lines) {
    return lines.filter((u) => !this.isIgnored(u.speaker));
  }

  setSpeakerIgnored(key, ignored, by) {
    const s = this.state.speakers[key];
    if (!s || s.typed || s.ignored === ignored) return;
    s.ignored = ignored;
    this.log('voices', `${by}: ${ignored ? 'muted' : 'unmuted'} ${s.name}`);
    this.changed();
  }

  /** Mute every voice except `keys`, including voices detected later. */
  listenOnly(keys, by) {
    for (const s of Object.values(this.state.speakers)) if (!s.typed) s.ignored = !keys.includes(s.key);
    this.state.newVoices = 'ignore';
    this.log('voices', `${by}: listening only to ${keys.map((k) => this.speakerName(k)).join(', ')}`);
    this.changed();
  }

  listenAll(by) {
    for (const s of Object.values(this.state.speakers)) s.ignored = false;
    this.state.newVoices = 'listen';
    this.log('voices', `${by}: listening to everyone`);
    this.changed();
  }

  findSpeaker(name) {
    const q = name.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    if (!q) return null;
    const voices = Object.values(this.state.speakers).filter((s) => !s.typed);
    const words = ` ${q} `;
    return voices.find((s) => s.name.toLowerCase() === q) ?? voices.find((s) => words.includes(` ${s.name.toLowerCase()} `)) ?? null;
  }

  #typedSpeakerKey(clientId) {
    const key = `typed:${clientId}`;
    const p = this.state.participants[clientId];
    const existing = this.state.speakers[key];
    if (!existing) {
      const n = Object.keys(this.state.speakers).length;
      this.state.speakers[key] = { key, name: p?.name ?? 'Someone', color: SPEAKER_COLORS[n % SPEAKER_COLORS.length], typed: true };
    } else if (p) existing.name = p.name;
    return key;
  }

  #participantName(clientId) {
    return this.state.participants[clientId]?.name ?? 'Someone';
  }

  speakerName(key) {
    return this.state.speakers[key]?.name ?? key;
  }

  renameSpeaker(key, name, { manual = true } = {}) {
    const s = this.state.speakers[key];
    if (!s || !name?.trim() || (!manual && s.manual)) return;
    s.name = name.trim().slice(0, 40);
    if (manual) s.manual = true;
    this.changed();
  }

  #mergeSpeakers(clientId, fromId, toId) {
    const from = `${clientId}:${fromId}`;
    const to = this.#speakerKey(clientId, toId);
    if (!this.state.speakers[from]) return;
    for (const u of this.state.transcript) if (u.speaker === from) u.speaker = to;
    this.state.speakers[to].ignored = this.state.speakers[to].ignored && this.state.speakers[from].ignored;
    if (this.state.speakers[from].manual && !this.state.speakers[to].manual) {
      this.state.speakers[to].name = this.state.speakers[from].name;
      this.state.speakers[to].manual = true;
    }
    delete this.state.speakers[from];
    this.changed();
  }

  addUtterance(speakerKey, text, source) {
    const u = { id: randomUUID(), speaker: speakerKey, text, ts: Date.now(), source };
    this.state.transcript.push(u);
    this.changed();
    this.#emit('utterance', u);
  }

  // ---------- proposals & approvals ----------

  addProposal({ title, plan, direct = false }) {
    const p = {
      id: randomUUID(),
      title,
      plan,
      status: 'pending',
      votes: {},
      feedback: [],
      createdAt: Date.now(),
      result: null,
    };
    this.state.proposals.push(p);
    this.log('proposal', `Helper proposes: ${title}`);
    if (this.state.approvalMode === 'auto') this.#approve(p, 'auto-approve');
    else if (direct && this.state.directSkipsApproval) this.#approve(p, 'asked directly');
    this.changed();
    return p;
  }

  /** Records a vote on a proposal or the draft and returns the outcome under the room's approval mode. */
  #tally(item, clientId, vote, reason) {
    const voter = this.state.participants[clientId];
    if (!voter) return null;
    item.votes[clientId] = vote;
    if (reason?.trim()) item.feedback.push({ by: voter.name, text: reason.trim() });

    const mode = this.state.approvalMode;
    const ups = Object.values(item.votes).filter((v) => v === 'up').length;
    const downs = Object.values(item.votes).filter((v) => v === 'down').length;
    const n = Math.max(1, this.connectedCount());

    if (mode === 'host') {
      if (clientId !== this.state.hostClientId) return null;
      return { outcome: vote === 'up' ? 'approve' : 'reject', by: voter.name };
    }
    if (mode === 'anyone' || mode === 'auto') return { outcome: vote === 'up' ? 'approve' : 'reject', by: voter.name };
    if (ups > n / 2) return { outcome: 'approve', by: `${ups}/${n} votes` };
    if (downs >= n / 2) return { outcome: 'reject', by: `${downs}/${n} votes` };
    return null;
  }

  vote(clientId, proposalId, vote, reason) {
    const p = this.state.proposals.find((x) => x.id === proposalId);
    if (!p || p.status !== 'pending') return;
    const result = this.#tally(p, clientId, vote, reason);
    if (result?.outcome === 'approve') this.#approve(p, result.by);
    if (result?.outcome === 'reject') this.#reject(p, result.by);
    this.changed();
  }

  // ---------- live draft ----------

  setDraft(info) {
    const prev = this.state.draft;
    this.state.draft = info && {
      votes: prev?.gen === info.gen ? prev.votes : {},
      feedback: prev?.gen === info.gen ? prev.feedback : [],
      ...info,
      updatedAt: Date.now(),
    };
    this.changed();
  }

  voteDraft(clientId, vote, reason) {
    const d = this.state.draft;
    if (!d) return;
    const result = this.#tally(d, clientId, vote, reason);
    if (result) this.#emit('draftDecision', { outcome: result.outcome === 'approve' ? 'keep' : 'discard', by: result.by, feedback: d.feedback });
    this.changed();
  }

  /** For spoken "Helper, keep it" / "scrap it", which count as a decision only when direct requests skip votes. */
  decideDraftByVoice(outcome, speakerKey) {
    if (!this.state.draft) return false;
    if (!this.state.directSkipsApproval && this.state.approvalMode !== 'auto') return false;
    this.#emit('draftDecision', { outcome, by: `${this.speakerName(speakerKey)}, by voice`, feedback: this.state.draft.feedback });
    return true;
  }

  setFocus(label, ids) {
    this.state.agentFocus = ids?.length ? { label, ids } : null;
    this.changed();
  }

  #approve(p, by) {
    p.status = 'approved';
    p.approvedBy = by;
    this.log('approved', `Approved (${by}): ${p.title}`);
    this.#emit('proposalApproved', p);
  }

  #reject(p, by) {
    p.status = 'rejected';
    const why = p.feedback.length ? ` — "${p.feedback.at(-1).text}"` : '';
    this.log('rejected', `Rejected (${by}): ${p.title}${why}`);
  }

  // ---------- connections ----------

  #onConnection(ws) {
    ws.on('message', (data, isBinary) => {
      const meta = this.sockets.get(ws);
      if (isBinary) {
        if (meta) this.streams.get(meta.clientId)?.send(data);
        return;
      }
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.type === 'hello') return this.#hello(ws, msg);
      if (!meta) return;
      this.#handle(meta.clientId, msg);
    });
    ws.on('close', () => {
      const meta = this.sockets.get(ws);
      this.sockets.delete(ws);
      if (!meta) return;
      const stillHere = [...this.sockets.values()].some((m) => m.clientId === meta.clientId);
      if (!stillHere && this.state.participants[meta.clientId]) {
        this.state.participants[meta.clientId].connected = false;
        this.state.participants[meta.clientId].micOn = false;
        this.#stopMic(meta.clientId);
        this.changed();
      }
    });
  }

  #hello(ws, { clientId, name, hostToken, aux }) {
    if (!clientId) return;
    this.sockets.set(ws, { clientId, aux: !!aux });
    const existing = this.state.participants[clientId];
    if (!aux || !existing) {
      const isHost = hostToken === this.hostToken;
      if (isHost) this.state.hostClientId = clientId;
      this.state.participants[clientId] = {
        id: clientId,
        name: (name || existing?.name || 'Guest').slice(0, 40),
        isHost: isHost || !!existing?.isHost,
        micOn: existing?.micOn ?? false,
        connected: true,
      };
      if (!existing) this.log('join', `${this.state.participants[clientId].name} joined`);
    } else {
      existing.connected = true;
    }
    ws.send(JSON.stringify({ type: 'state', state: this.state }));
    this.changed();
  }

  #handle(clientId, msg) {
    const me = this.state.participants[clientId];
    switch (msg.type) {
      case 'mic_start':
        return this.#startMic(clientId);
      case 'mic_stop':
        return this.#stopMic(clientId);
      case 'say': {
        const text = String(msg.text || '').trim();
        if (!text) return;
        this.addUtterance(this.#typedSpeakerKey(clientId), text, 'typed');
        return;
      }
      case 'vote':
        return this.vote(clientId, msg.proposalId, msg.vote, msg.reason);
      case 'set_mode':
        if (clientId === this.state.hostClientId && APPROVAL_MODES.includes(msg.mode)) {
          this.state.approvalMode = msg.mode;
          this.log('mode', `Approval mode: ${msg.mode}`);
        }
        return;
      case 'vote_draft':
        return this.voteDraft(clientId, msg.vote, msg.reason);
      case 'set_drafting':
        if (clientId === this.state.hostClientId) {
          this.state.drafting = !!msg.value;
          this.log('mode', `Live drafting ${msg.value ? 'on' : 'paused'}`);
        }
        return;
      case 'set_direct_skip':
        if (clientId === this.state.hostClientId) {
          this.state.directSkipsApproval = !!msg.value;
          this.log('mode', `"Helper, …" requests ${msg.value ? 'skip' : 'need'} approval`);
        }
        return;
      case 'rename_speaker':
        return this.renameSpeaker(msg.key, msg.name);
      case 'set_speaker_ignored':
        return this.setSpeakerIgnored(msg.key, !!msg.ignored, this.#participantName(clientId));
      case 'listen_only':
        return this.listenOnly([msg.key], this.#participantName(clientId));
      case 'listen_all':
        return this.listenAll(this.#participantName(clientId));
      case 'toggle_task': {
        const t = this.state.notes.tasks[msg.index];
        if (t) {
          t.done = !t.done;
          this.changed();
        }
        return;
      }
      case 'trigger':
        this.log('trigger', `${me?.name ?? 'Someone'} asked Helper to catch up`);
        return this.#emit('trigger', { force: true });
    }
  }

  #startMic(clientId) {
    const p = this.state.participants[clientId];
    if (!p) return;
    if (!this.elevenlabsKey) {
      this.log('error', 'No ELEVENLABS_API_KEY on the host — voice is disabled, but typing still works.');
      return;
    }
    this.#stopMic(clientId);
    const stream = new ScribeStream({
      apiKey: this.elevenlabsKey,
      onUtterance: (id, text) => this.addUtterance(this.#speakerKey(clientId, id), text, 'voice'),
      onInterim: (id, text) => {
        const key = this.#speakerKey(clientId, id);
        this.#broadcast({ type: 'live', clientId, speaker: key, text });
      },
      onMerge: (from, to) => this.#mergeSpeakers(clientId, from, to),
      onNames: (names) => {
        for (const [id, name] of Object.entries(names)) {
          this.renameSpeaker(this.#speakerKey(clientId, id), name, { manual: false });
        }
      },
      onError: (err) => this.log('error', `Transcription error (${p.name}'s mic): ${err.message}`),
    });
    this.streams.set(clientId, stream);
    p.micOn = true;
    this.log('mic', `${p.name}'s mic is live`);
  }

  #stopMic(clientId) {
    const s = this.streams.get(clientId);
    if (s) {
      s.close();
      this.streams.delete(clientId);
    }
    const p = this.state.participants[clientId];
    if (p?.micOn) {
      p.micOn = false;
      this.changed();
    }
  }

  close() {
    for (const s of this.streams.values()) s.close();
    this.wss.close();
  }
}
