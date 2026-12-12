# Hackathon Helper

A desktop AI teammate for hackathon teams. It listens to the room, tells speakers apart, keeps Granola-style notes, and proposes whiteboard actions. When the team approves one, it draws on a shared Excalidraw canvas through the Excalidraw MCP server, and you can keep steering it by voice while it works.

## Run

```bash
cp .env.example .env   # add ELEVENLABS_API_KEY; Claude runs on AWS Bedrock via your default AWS credentials (or set ANTHROPIC_API_KEY)
npm install
npm run dev            # or: npm start (production build)
```

One person clicks **Start room**: the canvas, the agent, and transcription all run on their machine. Teammates on the same Wi-Fi open the app, click **Join**, and enter the address shown in the host's top bar. Only the host needs API keys.

## How it works

- **Voice**: each laptop streams 16 kHz PCM to the host, which opens an ElevenLabs `scribe_v3_live` session per mic with `diarize=true` and `infer_speaker_names=true`. One laptop in the middle of the table is enough; click a speaker chip to rename it.
- **Listener** (Claude): runs after every few utterances, or right away when someone says "Helper, …". It rewrites the notes and proposes 0–2 whiteboard actions.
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

## Cloud computer (MCP)

Shared remote browser agent on EC2. Teammates: see **[autocua-cloud/README.md](autocua-cloud/README.md)** for how to open the tunnel and add the MCP server in Cursor.
