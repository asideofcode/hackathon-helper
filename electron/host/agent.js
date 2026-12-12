import Anthropic from '@anthropic-ai/sdk';
import { AnthropicBedrock } from '@anthropic-ai/bedrock-sdk';
import { DraftBoard } from './draft.js';

const DEFAULT_BEDROCK_MODEL = 'eu.anthropic.claude-sonnet-5-5';
const DEFAULT_BEDROCK_LISTENER_MODEL = 'eu.anthropic.claude-haiku-5-5';

const WAKE_WORD = /\b(hey\s+)?(helper|hack\s?bot)\b/i;
const KEEP_DRAFT = /\b(keep|save|lock in|ship|commit|approve)\b.*\b(it|that|this|draft|preview)\b/i;
const DISCARD_DRAFT = /\b(discard|scrap|bin|drop|clear|delete|kill)\b.*\b(it|that|this|draft|preview)\b/i;
const LISTEN_ONLY_ME = /\b(only|just)\s+(listen|pay attention)\s+to\s+(me|my voice|us)\b|\blisten\s+(only|just)\s+to\s+(me|my voice)\b|\bignore\s+(everyone|everybody)\s+(else|but me)\b/i;
const LISTEN_ALL = /\b(listen|pay attention)\s+to\s+(everyone|everybody|all of us|all voices)\b|\bunmute\s+(everyone|everybody|all)\b/i;
const IGNORE_VOICE = /\b(?:ignore|mute|stop listening to|tune out)\s+(.+?)[.!?]*$/i;
const UNIGNORE_VOICE = /\b(?:unmute|start listening to|listen to)\s+(.+?)\s*(?:again|too|as well)?[.!?]*$/i;

// Mermaid conversion and destructive/file tools are left out: Mermaid needs a browser tab,
// and the agent should never wipe or export the shared board on its own.
// set_viewport is left out so the agent never moves anyone's camera, and screenshots are left
// out because the extra model round trip made drawing noticeably slower.
const EXECUTOR_TOOLS = new Set([
  'create_element',
  'batch_create_elements',
  'update_element',
  'delete_element',
  'query_elements',
  'get_element',
  'describe_scene',
  'align_elements',
  'distribute_elements',
  'group_elements',
  'duplicate_elements',
  'snapshot_scene',
  'read_diagram_guide',
]);

const LISTENER_SYSTEM = `You are Helper, an AI teammate quietly listening to a hackathon team brainstorm.
Several people talk at once; the transcript is diarized into speaker labels that may be wrong or unnamed.
The team shares a live Excalidraw whiteboard. On it you maintain a LIVE DRAFT: a preview diagram of whatever the team is describing right now, which they can keep or discard.

Every time you are called, respond ONLY by calling the update_room tool exactly once (never reply with plain text):
- notes: rewrite the full, current meeting notes (Granola-style, crisp, no fluff). Keep anything still true from the previous notes. Attribute tasks to people when someone volunteers or is assigned. Tasks are for humans only.
- speaker_names: only when the transcript makes a speaker's real name clear (e.g. "I'm Sam", or someone addressing them by name).
- draft: keep the live draft in sync with the conversation as it happens (see "Drawing the live draft").
  - action "update" with the FULL new diagram whenever the conversation adds, changes or removes something diagrammable.
  - Keep node ids stable between updates (e.g. "app", "api", "db") so only what changed is redrawn.
  - Incorporate what people just said, including corrections ("actually let's use Supabase instead"). Follow the most recent topic; if the conversation moves to a different topic, replace the draft.
  - action "keep" when nothing diagrammable changed. Respect discarded drafts and their feedback in the draft history.
  - Drafts in the history marked "kept on the board" are finished and already on the whiteboard. Never redraw them or their content in a new draft; start a new draft only for something new the team discusses after that. When the draft is empty and nothing new has been said since the last keep, use "keep".
- reply: only when someone asks you a question that needs an answer in words; one or two sentences.

- board_edit: rarely; see below.

There is only ever ONE proposal in front of the team: the live draft. It should evolve with the conversation rather than being replaced by separate requests.
Requests addressed to you ("Helper, …") are listed under "Direct instructions". Apply them to the draft right away (action "update"), starting a draft if there is none. Only when an instruction is about content already kept on the board outside the draft (e.g. "make the kept architecture diagram's database red", "remove the old flow") put a short, self-contained instruction in board_edit instead (and leave the draft as is). If it's a question, answer it in reply.
Do not invent decisions the team has not made. If there is not enough signal yet, keep notes minimal and the draft unchanged.

## Drawing the live draft
The draft is what the team will screenshot into their pitch deck, so make it the diagram a senior engineer or designer would sketch for them: specific, structured and genuinely useful. A row of generic boxes is a failure.

Pick the kind that fits what they're describing:
- "architecture" for systems. Put nodes into groups that read as layers or boundaries, ordered left to right as data flows (e.g. "Users", "Mobile app", "Backend (Fly.io)", "AI", "Data", "Third parties"). Show every real component they mentioned and the obvious glue they implied but didn't name (an API layer between app and database, an auth provider, a job queue for slow AI calls, object storage for uploads), but nothing speculative.
- "flow" for user journeys and processes. Start with a "start" node and finish with an "end" node, use "decision" nodes for branches (label the outgoing edges "yes"/"no" or with the condition), and use groups as swimlanes when several actors are involved (e.g. "Student", "App", "AI").
- "board" for scope, features, tasks or pitch structure. Use columns such as "Must have" / "Nice to have" / "Later", or one column per person for task splits, or Problem / Solution / Demo / Ask for a pitch.
- "timeline" for schedules and roadmaps: nodes in order, each with column set to its time (e.g. "Sat 10:00", "Hour 6", "Week 2").

Make every node earn its place:
- kind gives each node its shape and color: actor (a person or role), client (web/mobile app), edge (CDN, gateway, auth), service (backend/API/worker), ai (LLM, model, embeddings, vision), queue (jobs, events, pub/sub), database, storage (files, blobs), cache, external (third-party API or SaaS); step, decision, start, end for flows; card for boards.
- label: the specific thing in 1-4 words ("Next.js web app", "Claude vision", "Postgres"), never generic words like "Frontend" or "Database" when they named the tech.
- detail: a short second line with the tech, responsibility or key data ("React Native · Expo", "extracts ingredients", "users, recipes", "owner: Sam"). Most nodes should have one.
- emphasis: true for the one or two nodes that make the idea special.
- detail stays under about 30 characters.
- edges: label what moves or happens in 1-2 words ("photo", "recipes", "webhook"). Set style to "async" for queues, events and webhooks, "data" for reads and writes to stores, "optional" for nice-to-haves, otherwise "sync". For flows, number the main path with step.
- subtitle: one line saying what the diagram shows or the key insight ("Photo in, recipes out in under 5 seconds").
- notes: up to 3 sticky notes for what the team should remember: open questions, risks, hackathon shortcuts ("Mock payments for the demo"). Tie each to a node with near when it's about one.
- Aim for 5-14 nodes. If the system is bigger, show the most important path in detail rather than everything shallowly.`;

const EXECUTOR_SYSTEM = `You are Helper, an AI teammate executing an approved action on a shared, live Excalidraw whiteboard.
Humans are editing the same canvas while you work.

Speed matters: the team is waiting. Aim to finish in a single batch_create_elements call.

Rules:
- The current board is described in the message; don't call describe_scene unless you need more detail. Never delete or move elements you did not create unless the plan explicitly says to.
- The live draft in progress (if any) is managed automatically: never touch elements with its id prefix (given in the message), and don't draw inside or overlapping its dashed zone. Diagrams the team already kept (other "hh-d…" ids) are fair game when the request is about them.
- Put new content in empty space (to the right of or below existing content), and keep related things grouped and aligned so nothing overlaps.
- Use batch_create_elements. Give every shape an id you choose (e.g. "hh-api") and a "text" label, and connect shapes with arrows using startElementId/endElementId.
- Never change the viewport, zoom, or scroll.
- The request may be a raw spoken instruction ("Helper, draw the architecture"). Use the notes and conversation to fill in the details.
- If the request isn't something to do on the board (e.g. a question), don't call tools; just answer in one or two sentences.
- Live conversation from the team may arrive between tool calls. If it clearly steers your task, adapt; otherwise ignore it.
- Finish with one short sentence describing what you did.

Visual style (match the live drafts so the board looks like one coherent piece of work):
- Title as a text element (fontSize 30, fontFamily 5) above the diagram, with a one-line gray (#868e96) subtitle at fontSize 16.
- Shapes use fontFamily 5, fontSize 16, strokeWidth 2, and labels of the form "Name\\nshort detail" (e.g. "Postgres\\nusers, recipes"). No emoji.
- Colors by role: client #d0ebff/#1971c2, service #e5dbff/#6741d9, AI #fcc2d7/#c2255c, queue #ffe8cc/#e8590c, database or storage #c3fae8/#087f5b, cache #fff3bf/#e67700, external #f1f3f5/#868e96 with a dashed stroke, person: white ellipse. Flows: steps #e7f5ff/#1971c2, decisions as diamonds #fff3bf/#f08c00, start/end as ellipses (green #d3f9d8/#2f9e44, red #ffe3e3/#e03131).
- Group layers in background zone rectangles (#f8f9fa fill, #dee2e6 stroke, roughness 0) with a small uppercase gray label (fontSize 13, fontFamily 3). Create zones first so they sit underneath.
- Shapes about 220×70 (92 tall with a detail line), at least 130px apart horizontally when arrows have labels and 32px vertically.
- Label arrows with what flows ("photo", "webhook"). Dashed orange (#e8590c) for async, green (#087f5b) with endArrowhead "dot" for data access, dotted gray for optional.
- Sticky notes for risks and open questions: #fff3bf rectangles with a #fab005 stroke.`;

const UPDATE_ROOM_TOOL = {
  name: 'update_room',
  description: 'Update the shared meeting notes, name speakers, and keep the live draft in sync.',
  input_schema: {
    type: 'object',
    properties: {
      notes: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Working name of the project/idea.' },
          pitch: { type: 'string', description: 'One or two sentence pitch of the idea as currently understood.' },
          decisions: { type: 'array', items: { type: 'string' } },
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: { text: { type: 'string' }, owner: { type: 'string' } },
              required: ['text'],
            },
          },
          open_questions: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'pitch', 'decisions', 'tasks', 'open_questions'],
      },
      speaker_names: {
        type: 'array',
        items: {
          type: 'object',
          properties: { speaker_label: { type: 'string' }, name: { type: 'string' } },
          required: ['speaker_label', 'name'],
        },
      },
      draft: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['keep', 'update'] },
          kind: { type: 'string', enum: ['architecture', 'flow', 'board', 'timeline'] },
          title: { type: 'string', description: 'e.g. "SnapChef architecture" or "MVP scope".' },
          subtitle: { type: 'string', description: 'One line: what this shows or the key insight.' },
          groups: {
            type: 'array',
            description: 'Architecture layers/boundaries (left to right) or flow swimlanes (top to bottom), in order.',
            items: {
              type: 'object',
              properties: { id: { type: 'string' }, label: { type: 'string' } },
              required: ['id', 'label'],
            },
          },
          nodes: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                label: { type: 'string', description: '1-4 words, specific.' },
                detail: { type: 'string', description: 'Short second line: tech, responsibility or key data.' },
                kind: {
                  type: 'string',
                  enum: ['actor', 'client', 'edge', 'service', 'ai', 'queue', 'database', 'storage', 'cache', 'external', 'step', 'decision', 'start', 'end', 'card'],
                },
                group: { type: 'string', description: 'Id of the group (layer or swimlane) this node belongs to; for boards, a tint group such as an owner.' },
                column: { type: 'string', description: 'Boards: the column. Timelines: the time label.' },
                emphasis: { type: 'boolean' },
              },
              required: ['id', 'label', 'kind'],
            },
          },
          edges: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                from: { type: 'string' },
                to: { type: 'string' },
                label: { type: 'string' },
                style: { type: 'string', enum: ['sync', 'async', 'data', 'optional'] },
                step: { type: 'number', description: 'Flows: order along the main path.' },
              },
              required: ['from', 'to'],
            },
          },
          notes: {
            type: 'array',
            items: {
              type: 'object',
              properties: { text: { type: 'string' }, near: { type: 'string', description: 'Node id the note is about.' } },
              required: ['text'],
            },
          },
        },
        required: ['action'],
      },
      reply: { type: 'string' },
      board_edit: { type: 'string', description: 'An instruction for changing content already kept on the board (outside the live draft).' },
    },
    required: ['notes'],
  },
};

// Uses a direct Anthropic key when given, otherwise Bedrock with the default AWS credential chain.
function createClient({ apiKey, awsRegion }) {
  if (apiKey) return { client: new Anthropic({ apiKey }), bedrock: false };
  return { client: new AnthropicBedrock({ awsRegion: awsRegion || 'eu-west-2' }), bedrock: true };
}

async function pickModel(client, { preferred, family, bedrock, bedrockDefault, fallback }) {
  if (preferred) return preferred;
  if (bedrock) return bedrockDefault;
  try {
    for await (const m of client.models.list({ limit: 50 })) {
      if (m.id.includes(family)) return m.id;
    }
  } catch {}
  return fallback;
}

// Create tools answer with a summary line followed by JSON describing the new elements.
function createdIds(content) {
  const text = content.find((c) => c.type === 'text')?.text ?? '';
  try {
    const json = JSON.parse(text.slice(text.indexOf('{')));
    return [...(json.elements ?? []), ...(json.element ? [json.element] : [])].map((e) => e.id).filter(Boolean);
  } catch {
    return [...text.matchAll(/"id":\s*"([^"]+)"/g)].map((m) => m[1]);
  }
}

function mcpContentToClaude(content = []) {
  const out = [];
  for (const c of content) {
    if (c.type === 'text') out.push({ type: 'text', text: c.text.slice(0, 12000) });
    else if (c.type === 'image') out.push({ type: 'image', source: { type: 'base64', media_type: c.mimeType, data: c.data } });
  }
  return out.length ? out : [{ type: 'text', text: '(no output)' }];
}

export class Agent {
  constructor({ room, canvas, canvasUrl, apiKey, awsRegion, model, listenerModel }) {
    this.room = room;
    this.canvas = canvas;
    this.draft = new DraftBoard({ mcp: canvas.mcp, canvasUrl });
    this.draftQueue = Promise.resolve();
    const { client, bedrock } = createClient({ apiKey, awsRegion });
    this.client = client;
    this.provider = bedrock ? `Bedrock ${awsRegion || 'eu-west-2'}` : 'Anthropic API';
    // A fast model keeps notes/proposals snappy; the stronger model does the drawing.
    this.modelPromise = pickModel(client, {
      preferred: model,
      family: 'sonnet',
      bedrock,
      bedrockDefault: DEFAULT_BEDROCK_MODEL,
      fallback: 'claude-sonnet-4-5',
    });
    this.listenerModelPromise = pickModel(client, {
      preferred: listenerModel,
      family: 'haiku',
      bedrock,
      bedrockDefault: DEFAULT_BEDROCK_LISTENER_MODEL,
      fallback: 'claude-haiku-4-5',
    });
    this.tools = canvas.tools
      .filter((t) => EXECUTOR_TOOLS.has(t.name))
      .map((t) => ({ name: t.name, description: t.description ?? '', input_schema: t.inputSchema }));
    this.directQueue = [];
    this.edits = [];
    this.newSinceRun = 0;
    this.lastRunAt = 0;
    this.listening = false;
    this.rerun = false;
    this.executing = null;
    this.queue = [];

    room.on('utterance', (u) => this.#onUtterance(u));
    room.on('trigger', () => this.#schedule(0));
    room.on('proposalApproved', (p) => {
      this.queue.push(p);
      this.#drainQueue();
    });
    room.on('draftDecision', (d) => this.#decideDraft(d));
    Promise.all([this.listenerModelPromise, this.modelPromise]).then(([l, m]) =>
      room.log('agent', `Helper ready via ${this.provider}: listening with ${l}, drawing with ${m}`),
    );
  }

  // ---------- listener ----------

  /** "Helper, only listen to me" / "listen to everyone" / "ignore Speaker B" / "unmute Sam". */
  #voiceCommand(u) {
    const room = this.room;
    const who = room.speakerName(u.speaker);
    if (LISTEN_ONLY_ME.test(u.text)) {
      const mine = u.source === 'typed'
        ? Object.keys(room.state.speakers).filter((k) => k.startsWith(`${u.speaker.slice('typed:'.length)}:`))
        : [u.speaker];
      if (mine.length) room.listenOnly(mine, `${who}, by voice`);
      return true;
    }
    if (LISTEN_ALL.test(u.text)) {
      room.listenAll(`${who}, by voice`);
      return true;
    }
    const ignore = u.text.match(IGNORE_VOICE);
    const target = ignore && room.findSpeaker(ignore[1]);
    if (target && target.key !== u.speaker) {
      room.setSpeakerIgnored(target.key, true, `${who}, by voice`);
      return true;
    }
    const unignore = u.text.match(UNIGNORE_VOICE);
    const back = unignore && room.findSpeaker(unignore[1]);
    if (back?.ignored) {
      room.setSpeakerIgnored(back.key, false, `${who}, by voice`);
      return true;
    }
    return false;
  }

  #onUtterance(u) {
    if (this.room.isIgnored(u.speaker)) return;
    const { state } = this.room;
    const direct = WAKE_WORD.test(u.text);
    if (direct && this.#voiceCommand(u)) return;
    this.newSinceRun++;
    if (direct && state.draft) {
      if (KEEP_DRAFT.test(u.text) && this.room.decideDraftByVoice('keep', u.speaker)) return;
      if (DISCARD_DRAFT.test(u.text) && this.room.decideDraftByVoice('discard', u.speaker)) return;
    }
    if (direct) {
      this.directQueue.push(`${this.room.speakerName(u.speaker)}: ${u.text}`);
      return this.#schedule(0);
    }
    if (u.source === 'typed') return this.#schedule(0);
    this.#schedule(this.newSinceRun >= 2 ? 1500 : 4000);
  }

  #schedule(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.#listen(), delay);
  }

  #transcriptText(lines) {
    return lines
      .map((u) => `[${this.room.speakerName(u.speaker)}]${u.source === 'typed' ? ' (typed)' : ''}: ${u.text}`)
      .join('\n');
  }

  #transcriptWithMarkers(lines) {
    const marks = this.room.state.draftHistory
      .filter((h) => h.ts >= (lines[0]?.ts ?? 0))
      .map((h) => ({ ts: h.ts, text: `--- draft "${h.title}" ${h.outcome} ---` }));
    return [...lines.map((u) => ({ ts: u.ts, text: this.#transcriptText([u]) })), ...marks]
      .sort((a, b) => a.ts - b.ts)
      .map((x) => x.text)
      .join('\n');
  }

  async #boardDescription() {
    try {
      const res = await this.canvas.mcp.callTool({ name: 'describe_scene', arguments: {} });
      return (res.content?.find((c) => c.type === 'text')?.text ?? '').slice(0, 4000);
    } catch (e) {
      return `(could not read board: ${e.message})`;
    }
  }

  async #listen() {
    if (this.listening) {
      this.rerun = true;
      return;
    }
    const { state } = this.room;
    const heard = this.room.heard(state.transcript);
    if (!heard.length) return;
    this.listening = true;
    this.newSinceRun = 0;
    this.lastRunAt = Date.now();
    if (!this.executing) this.room.setAgentStatus('thinking');

    try {
      const model = await this.listenerModelPromise;
      const recent = heard.slice(-80);
      const direct = this.directQueue.splice(0);
      const edits = this.edits.slice(-10).map((e) => ({ instruction: e.title, status: e.status }));
      const speakers = Object.values(state.speakers)
        .filter((s) => !s.typed && !s.ignored)
        .map((s) => s.name);

      const prompt = [
        `## Current notes\n${JSON.stringify(state.notes, null, 2)}`,
        `## Speaker labels in use\n${speakers.join(', ') || '(none yet)'}`,
        `## Board edits already made on request\n${edits.length ? JSON.stringify(edits, null, 2) : '(none)'}`,
        this.executing ? `## Currently editing the board\n${this.executing.title}` : '',
        state.drafting
          ? `## Live draft right now\n${this.draft.spec ? JSON.stringify(this.draft.spec) : '(empty)'}\n\n## Draft history\n${
              state.draftHistory.length ? JSON.stringify(state.draftHistory.slice(-8)) : '(none)'
            }`
          : '## Live draft\nPaused by the host: always use draft action "keep", and put direct drawing instructions in board_edit.',
        `## Whiteboard right now\n${await this.#boardDescription()}`,
        `## Transcript (most recent last)\n${this.#transcriptWithMarkers(recent)}`,
        direct.length ? `## Direct instructions just given (act on these now)\n${direct.map((d) => `- ${d}`).join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const res = await this.client.messages.create({
        model,
        max_tokens: 4000,
        system: LISTENER_SYSTEM,
        tools: [UPDATE_ROOM_TOOL],
        messages: [{ role: 'user', content: prompt }],
      });
      const call = res.content.find((c) => c.type === 'tool_use');
      if (call) this.#applyUpdate(call.input);
    } catch (e) {
      this.room.log('error', `Helper (listening) failed: ${e.message}`);
    } finally {
      this.listening = false;
      if (!this.executing) this.room.setAgentStatus('idle');
      if (this.rerun) {
        this.rerun = false;
        this.#schedule(300);
      }
    }
  }

  #applyUpdate({ notes, speaker_names, draft, reply, board_edit }) {
    const { state } = this.room;
    if (notes) {
      const doneByText = new Map(state.notes.tasks.map((t) => [t.text.toLowerCase(), t.done]));
      state.notes = {
        title: notes.title ?? '',
        pitch: notes.pitch ?? '',
        decisions: notes.decisions ?? [],
        open_questions: notes.open_questions ?? [],
        tasks: (notes.tasks ?? []).map((t) => ({ ...t, done: !!doneByText.get(t.text.toLowerCase()) })),
      };
    }
    for (const { speaker_label, name } of speaker_names ?? []) {
      const s = Object.values(state.speakers).find((x) => x.name === speaker_label && !x.typed);
      if (s && name && s.name !== name && !s.manual) {
        this.room.log('agent', `Helper thinks ${s.name} is ${name}`);
        this.room.renameSpeaker(s.key, name, { manual: false });
      }
    }
    if (draft?.action === 'update' && state.drafting && draft.nodes?.length) this.#renderDraft(draft);
    if (reply) this.room.log('reply', `Helper: ${reply}`);
    if (board_edit?.trim()) {
      const edit = { title: board_edit.trim(), plan: '', feedback: [], approvedBy: 'asked directly', status: 'queued' };
      this.edits.push(edit);
      this.queue.push(edit);
      this.#drainQueue();
    }
    this.room.changed();
  }

  // ---------- live draft ----------

  #enqueueDraft(task) {
    this.draftQueue = this.draftQueue.then(task).catch((e) => this.room.log('error', `Live draft: ${e.message}`));
    return this.draftQueue;
  }

  #renderDraft(spec) {
    const clean = {
      kind: ['architecture', 'flow', 'board', 'timeline'].includes(spec.kind) ? spec.kind : 'architecture',
      title: spec.title ?? '',
      subtitle: spec.subtitle ?? '',
      groups: (spec.groups ?? []).slice(0, 8),
      nodes: spec.nodes.slice(0, 24),
      edges: (spec.edges ?? []).slice(0, 40),
      notes: (spec.notes ?? []).slice(0, 3),
    };
    this.pendingDraft = clean;
    return this.#enqueueDraft(async () => {
      // Coalesce: if several updates queued up, only render the latest.
      if (this.pendingDraft !== clean) return;
      this.pendingDraft = null;
      const isNew = !this.room.state.draft;
      await this.draft.render(clean);
      this.room.setDraft({
        gen: this.draft.gen,
        title: clean.title,
        kind: clean.kind,
        nodeCount: clean.nodes.length,
        edgeCount: clean.edges.length,
        ids: this.draft.allIds(),
      });
      this.room.setFocus(`Live draft: ${clean.title}`, this.draft.allIds());
      if (isNew) this.room.log('draft', `Helper started a live draft: ${clean.title}`);
    });
  }

  #decideDraft({ outcome, by, feedback }) {
    return this.#enqueueDraft(async () => {
      const d = this.room.state.draft;
      if (!d) return;
      const { state } = this.room;
      if (outcome === 'keep') {
        const kept = await this.draft.keep();
        this.room.setFocus(d.title, kept);
        this.room.log('approved', `Kept the draft (${by}): ${d.title}`);
      } else {
        await this.draft.discard();
        this.room.setFocus(null, null);
        const why = feedback?.length ? ` — "${feedback.at(-1).text}"` : '';
        this.room.log('rejected', `Discarded the draft (${by}): ${d.title}${why}`);
      }
      state.draftHistory.push({
        ts: Date.now(),
        title: d.title,
        outcome: outcome === 'keep' ? 'kept on the board' : 'discarded',
        feedback: (feedback ?? []).map((f) => `${f.by}: ${f.text}`),
      });
      this.room.setDraft(null);
    });
  }

  // ---------- executor ----------

  async #drainQueue() {
    if (this.executing || !this.queue.length) return;
    const p = this.queue.shift();
    this.executing = p;
    p.status = 'running';
    this.room.state.working = p.title;
    this.room.setAgentStatus('drawing');
    try {
      p.result = await this.#execute(p);
      p.status = 'done';
      this.room.log('done', `Done: ${p.title}${p.result ? ` — ${p.result}` : ''}`);
    } catch (e) {
      p.status = 'failed';
      p.result = e.message;
      this.room.log('error', `Failed: ${p.title} — ${e.message}`);
    } finally {
      this.executing = null;
      this.room.state.working = null;
      this.room.setAgentStatus('idle');
      this.#drainQueue();
    }
  }

  async #execute(p) {
    const model = await this.modelPromise;
    const { state } = this.room;
    let seen = state.transcript.length;
    const context = [
      `## Meeting notes\n${JSON.stringify(state.notes, null, 2)}`,
      `## Recent conversation\n${this.#transcriptText(this.room.heard(state.transcript).slice(-30))}`,
      `## Current board\n${await this.#boardDescription()}`,
      state.draft ? `## Live draft in progress\nIds starting with "${this.draft.prefix}-" are the live draft: don't touch them.` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const messages = [
      {
        role: 'user',
        content: `${context}\n\n## Approved action (${p.approvedBy})\n${p.title}\n\n${p.plan}${
          p.feedback.length ? `\n\nFeedback from the team:\n${p.feedback.map((f) => `- ${f.by}: ${f.text}`).join('\n')}` : ''
        }`,
      },
    ];

    for (let turn = 0; turn < 24; turn++) {
      const res = await this.client.messages.create({
        model,
        max_tokens: 8000,
        system: EXECUTOR_SYSTEM,
        tools: this.tools,
        messages,
      });
      messages.push({ role: 'assistant', content: res.content });
      const calls = res.content.filter((c) => c.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !calls.length) {
        return res.content.filter((c) => c.type === 'text').map((c) => c.text).join(' ').trim();
      }

      const results = [];
      for (const call of calls) {
        this.room.log('tool', `Helper → ${call.name}${call.input?.elements ? ` (${call.input.elements.length} elements)` : ''}`);
        let content;
        let isError = false;
        try {
          const out = await this.canvas.mcp.callTool({ name: call.name, arguments: call.input ?? {} });
          content = mcpContentToClaude(out.content);
          isError = !!out.isError;
          if (process.env.HH_DEBUG) {
            const text = content.find((c) => c.type === 'text')?.text ?? '';
            console.log(`[tool ${call.name}] ${isError ? 'ERROR ' : ''}${text.slice(0, 300)}`);
          }
        } catch (e) {
          content = [{ type: 'text', text: `Tool error: ${e.message}` }];
          isError = true;
        }
        if (!isError && /create|duplicate/.test(call.name)) {
          p.elementIds = [...new Set([...(p.elementIds ?? []), ...createdIds(content)])];
          this.room.setFocus(p.title, p.elementIds);
        }
        results.push({ type: 'tool_result', tool_use_id: call.id, content, is_error: isError });
      }

      const fresh = this.room.heard(state.transcript.slice(seen));
      seen = state.transcript.length;
      if (fresh.length) {
        results.push({ type: 'text', text: `Live conversation from the team while you were working:\n${this.#transcriptText(fresh)}` });
      }
      messages.push({ role: 'user', content: results });
    }
    return 'Stopped after too many steps.';
  }
}
