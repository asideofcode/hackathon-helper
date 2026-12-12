import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { startCanvas } from './canvas.js';
import { Room } from './room.js';
import { Agent } from './agent.js';

// Overridable so a test host can run alongside the app. Joiners' UI assumes the defaults.
export const ROOM_PORT = Number(process.env.HH_ROOM_PORT) || 4646;
export const CANVAS_PORT = Number(process.env.HH_CANVAS_PORT) || 3737;

export function lanAddress() {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return '127.0.0.1';
}

export async function startHost({ anthropicKey, elevenlabsKey, model, awsRegion }) {
  const hostToken = randomUUID();
  const canvas = await startCanvas({ port: CANVAS_PORT });
  const room = new Room({ port: ROOM_PORT, hostToken, elevenlabsKey });
  new Agent({ room, canvas, canvasUrl: `http://127.0.0.1:${CANVAS_PORT}`, apiKey: anthropicKey, awsRegion, model });
  if (!elevenlabsKey) room.log('error', 'No ElevenLabs key: voice transcription is off. You can still type to Helper.');

  return {
    hostToken,
    address: lanAddress(),
    async stop() {
      room.close();
      await canvas.stop();
    },
  };
}
