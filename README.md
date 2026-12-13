# Hackathon Helper

A desktop AI teammate for hackathon teams. It listens to the room, tells speakers apart, keeps Granola-style notes, and proposes whiteboard actions. When the team approves one, it draws on a shared Excalidraw canvas through the Excalidraw MCP server, and you can keep steering it by voice while it works.

## Run

```bash
cp .env.example .env
# Required on the host: ELEVENLABS_API_KEY (live transcription + speaker labels)
# Claude: leave ANTHROPIC_API_KEY blank to use AWS Bedrock with your default AWS credentials,
#         or set ANTHROPIC_API_KEY to call Anthropic directly.
npm install
npm run dev            # or: npm start (production build)
```

One person clicks **Start room**: the canvas, the agent, and transcription all run on their machine. Teammates on the same Wi-Fi open the app, click **Join**, and enter the address shown in the host's top bar. Only the host needs API keys.

## Recording & speakers (teammates)

Live recording and “who said what” are handled by **ElevenLabs**, not by Claude. Claude only sees the text transcript afterwards (notes, proposals, drawing). Anthropic’s API has no speech-to-text or speaker diarization.

| Role | What you need |
|---|---|
| **Host** | `ELEVENLABS_API_KEY` in `.env` (or paste it on the Start room screen). Mic permission when you click **Listening**. |
| **Joiner** | Same Wi‑Fi as the host. No ElevenLabs key. Optional: turn on your own mic so your laptop is another pickup. |

**How to run a session**

1. Host: `npm run dev` → **Start room**. Note the address in the top bar (e.g. `192.168.x.x:4646`).
2. Host (and anyone else who wants): click **Listening** / ⌘⇧L so the mic is on. macOS will ask for microphone access once.
3. Joiners: open the app → **Join** → enter the host address.
4. Talk normally. One laptop in the middle of the table is often enough; more mics help if people are far apart.
5. Speaker chips appear as ElevenLabs labels people (`diarize` + `infer_speaker_names` on `scribe_v3_live`). Click a chip to rename someone (e.g. “Speaker 1” → “Alex”).
6. Say **“Helper, …”** when you want an instruction right away; otherwise the listener updates notes after a few utterances.

If the host has no ElevenLabs key, voice is disabled and typing still works. Check the host log for `ElevenLabs rejected the connection` if the key is wrong.

## How it works

- **Voice (ElevenLabs)**: each laptop streams 16 kHz PCM to the host; the host opens a `scribe_v3_live` session per mic with speaker diarization and name inference.
- **Listener (Claude)**: runs after every few utterances, or right away when someone says "Helper, …". It rewrites the notes and proposes 0–2 whiteboard actions.
- **Approval**: majority vote, anyone, host only, or auto. A rejection reason is fed back to the agent.
- **Executor** (Claude + Excalidraw MCP tools): draws the approved plan on the live canvas, screenshots its own work to check it, and takes in new conversation between tool calls so you can redirect it mid-drawing.
- **Floating pill**: always-on-top capsule with live captions and approve/reject buttons.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| ⌘⇧L | Toggle your mic |
| ⌘⇧Y / ⌘⇧N | Approve / reject the latest proposal |
| ⌘⇧H | Show / hide the floating pill |

Ports: room server `4646`, canvas `3737`.

## Cloud computer (AutoCua on AWS)

Shared remote browser agent on EC2. Deploy guide: **[autocua-cloud/DEPLOY.md](autocua-cloud/DEPLOY.md)**. Connect / MCP: [autocua-cloud/README.md](autocua-cloud/README.md), [autocua-cloud/MCP.md](autocua-cloud/MCP.md).
