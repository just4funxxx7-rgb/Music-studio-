import 'dotenv/config';
import crypto from 'crypto';
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Audio transcription and TTS require v1beta.
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const MODEL_NAME = 'gemini-helium';
const ALLOWED_TTS_VOICES = ['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr'] as const;
const ALLOWED_AUDIO_MIMES = ['audio/wav', 'audio/mp3', 'audio/mpeg', 'audio/webm', 'audio/ogg'] as const;

const ALLOWED_INSTRUMENTS = [
  'trap-kit',
  'train-kit',
  'brush-kit',
  'sub-808',
  'walking-bass',
  'warm-bass',
  'acoustic-guitar',
  'twang-guitar',
  'warm-keys',
  'pedal-steel',
  'fiddle',
  'brass-lead',
] as const;

const ALLOWED_ROOMS = ['studio', 'canyon', 'hall'] as const;
const ALLOWED_HITS = ['kick', 'snare', 'hat', 'openhat', 'rim'] as const;

const STEP_SCHEMA = {
  type: 'object',
  properties: {
    active: { type: 'boolean' },
    velocity: { type: 'number' },
    note: { type: 'integer' },
    hit: { type: 'string', enum: [...ALLOWED_HITS] },
  },
  required: ['active', 'velocity', 'note'],
};

const STEM_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    type: { type: 'string', enum: ['drums', 'bass', 'harmony', 'lead'] },
    instrument: { type: 'string', enum: [...ALLOWED_INSTRUMENTS] },
    vol: { type: 'number' },
    pan: { type: 'number' },
    steps: {
      type: 'array',
      items: STEP_SCHEMA,
      minItems: 16,
      maxItems: 16,
    },
  },
  required: ['name', 'type', 'instrument', 'vol', 'pan', 'steps'],
};

const DSP_SCHEMA = {
  type: 'object',
  properties: {
    eqLow: { type: 'number' },
    eqMid: { type: 'number' },
    eqHigh: { type: 'number' },
    reverb: { type: 'number' },
    reverbRoom: { type: 'string', enum: [...ALLOWED_ROOMS] },
    comp: { type: 'number' },
    drive: { type: 'number' },
    stereoWidth: { type: 'number' },
    masterGain: { type: 'number' },
  },
  required: ['eqLow', 'eqMid', 'eqHigh', 'reverb', 'reverbRoom', 'comp', 'drive', 'stereoWidth', 'masterGain'],
};

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const num = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeSteps(raw: unknown, isDrums: boolean) {
  const arr = Array.isArray(raw) ? raw : [];
  return Array.from({ length: 16 }, (_, idx) => {
    const item = arr[idx] && typeof arr[idx] === 'object' ? (arr[idx] as Record<string, unknown>) : {};
    const hit =
      typeof item.hit === 'string' && (ALLOWED_HITS as readonly string[]).includes(item.hit)
        ? item.hit
        : idx % 8 === 0
        ? 'kick'
        : idx % 8 === 4
        ? 'snare'
        : 'hat';
    return {
      active: Boolean(item.active),
      velocity: Number(clamp(item.velocity, 0.3, 1, 0.78).toFixed(2)),
      note: Math.round(clamp(item.note, 0, 7, 0)),
      ...(isDrums ? { hit } : {}),
    };
  });
}

function sanitizeDsp(raw: unknown) {
  const d = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    eqLow: Number(clamp(d.eqLow, -12, 12, 0).toFixed(1)),
    eqMid: Number(clamp(d.eqMid, -12, 12, 0).toFixed(1)),
    eqHigh: Number(clamp(d.eqHigh, -12, 12, 0).toFixed(1)),
    reverb: Math.round(clamp(d.reverb, 0, 80, 20)),
    reverbRoom:
      typeof d.reverbRoom === 'string' && (ALLOWED_ROOMS as readonly string[]).includes(d.reverbRoom)
        ? d.reverbRoom
        : 'studio',
    comp: Math.round(clamp(d.comp, -40, 0, -18)),
    drive: Math.round(clamp(d.drive, 0, 100, 12)),
    stereoWidth: Math.round(clamp(d.stereoWidth, 0, 150, 108)),
    masterGain: Number(clamp(d.masterGain, 0.2, 1.2, 0.9).toFixed(2)),
  };
}

function sanitizeStems(raw: unknown) {
  const arr = Array.isArray(raw) ? raw : [];
  const defaultTypes = ['drums', 'bass', 'harmony', 'lead'] as const;
  return defaultTypes.map((t, i) => {
    const found = arr.find((s) => s && typeof s === 'object' && (s as Record<string, unknown>).type === t) ?? arr[i];
    const s = found && typeof found === 'object' ? (found as Record<string, unknown>) : {};
    const defaultInst =
      t === 'drums' ? 'trap-kit' : t === 'bass' ? 'sub-808' : t === 'harmony' ? 'acoustic-guitar' : 'pedal-steel';
    return {
      id: `stem-${t}-${Date.now()}-${i}`,
      name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, 32) : t.toUpperCase(),
      type: t,
      instrument:
        typeof s.instrument === 'string' && (ALLOWED_INSTRUMENTS as readonly string[]).includes(s.instrument)
          ? s.instrument
          : defaultInst,
      vol: Number(clamp(s.vol, 0, 1, 0.78).toFixed(2)),
      pan: Number(clamp(s.pan, -1, 1, t === 'harmony' ? -0.2 : t === 'lead' ? 0.2 : 0).toFixed(2)),
      muted: false,
      solo: false,
      steps: sanitizeSteps(s.steps, t === 'drums'),
    };
  });
}

function sendGeminiError(res: Response, err: unknown) {
  const message = err instanceof Error ? err.message : 'Unable to reach AI studio engine.';
  const status = message.includes('API_KEY') || message.includes('PERMISSION_DENIED') ? 403 : 500;
  console.error('[Studio API Error]', message);
  res.status(status).json({ error: message });
}

function requireApiKey(res: Response): boolean {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets.',
    });
    return false;
  }
  return true;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req: Request, res: Response, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  }
  next();
});

app.use(express.json({ limit: '1mb' }));

// Optional Cloudflare Access JWT verification (activated when both env vars are configured).
const CF_TEAM_DOMAIN_REGEX = /^[a-z0-9-]+\.cloudflareaccess\.com$/i;
let cfJwksCache: { keys: Array<Record<string, unknown>>; expiresAt: number } | null = null;

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded + '='.repeat((4 - (padded.length % 4)) % 4), 'base64');
}

async function getCloudflareJwks(teamDomain: string): Promise<Array<Record<string, unknown>>> {
  if (cfJwksCache && cfJwksCache.expiresAt > Date.now()) {
    return cfJwksCache.keys;
  }
  const resp = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`, {
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    throw new Error(`Unable to fetch Cloudflare Access JWKS (HTTP ${resp.status}).`);
  }
  const json = (await resp.json()) as { keys?: Array<Record<string, unknown>> };
  const keys = Array.isArray(json.keys) ? json.keys : [];
  cfJwksCache = { keys, expiresAt: Date.now() + 60 * 60 * 1000 };
  return keys;
}

async function verifyCloudflareAccess(req: Request, res: Response, next: NextFunction) {
  if (req.path === '/health') {
    next();
    return;
  }
  const rawTeam = (process.env.CF_ACCESS_TEAM_DOMAIN || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const expectedAud = (process.env.CF_ACCESS_AUD || '').trim();
  if (!rawTeam || !expectedAud) {
    next();
    return;
  }
  if (!CF_TEAM_DOMAIN_REGEX.test(rawTeam)) {
    res.status(500).json({ error: 'Invalid CF_ACCESS_TEAM_DOMAIN format configured on server.' });
    return;
  }
  const token = req.get('Cf-Access-Jwt-Assertion');
  if (!token) {
    res.status(401).json({ error: 'Cloudflare Access authentication token required.' });
    return;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    res.status(401).json({ error: 'Malformed Cloudflare Access token.' });
    return;
  }
  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as { alg?: string; kid?: string };
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      iss?: string;
      aud?: string | string[];
      exp?: number;
      nbf?: number;
      email?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) {
      res.status(401).json({ error: 'Unsupported token algorithm.' });
      return;
    }
    const keys = await getCloudflareJwks(rawTeam);
    const jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      cfJwksCache = null;
      res.status(401).json({ error: 'Signing key not recognized.' });
      return;
    }
    const publicKey = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
    const signedData = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signature = base64UrlDecode(parts[2]);
    const validSig = crypto.verify('RSA-SHA256', signedData, publicKey, signature);
    if (!validSig) {
      res.status(401).json({ error: 'Invalid Cloudflare Access token signature.' });
      return;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (
      payload.iss !== `https://${rawTeam}` ||
      !audList.includes(expectedAud) ||
      (typeof payload.exp === 'number' && payload.exp <= nowSec) ||
      (typeof payload.nbf === 'number' && payload.nbf > nowSec)
    ) {
      res.status(401).json({ error: 'Cloudflare Access token claims rejected.' });
      return;
    }
    res.locals.cfAccessEmail = payload.email || '';
    next();
  } catch (err) {
    console.error('[CF Access Verify Error]', err instanceof Error ? err.message : String(err));
    res.status(401).json({ error: 'Cloudflare Access verification failed.' });
  }
}

app.use('/api', verifyCloudflareAccess);

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    model: MODEL_NAME,
    configured: Boolean(process.env.GEMINI_API_KEY),
    hfConfigured: Boolean(process.env.HF_TOKEN && process.env.HF_TOKEN.trim()),
    cfAccessEnforced: Boolean(process.env.CF_ACCESS_TEAM_DOMAIN && process.env.CF_ACCESS_AUD),
  });
});

// 1. Prompt-to-Music Composition & Arrangement
app.post('/api/studio/generate-track', async (req: Request, res: Response) => {
  if (!requireApiKey(res)) return;
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 1000) : '';
  const requestedTitle = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';

  if (!prompt) {
    res.status(400).json({ error: 'Please provide a music prompt describing style, mood, instruments, or tempo.' });
    return;
  }

  try {
    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      store: false,
      generation_config: { thinking_level: 'low' },
      system_instruction: `You are a seasoned Nashville and hip-hop executive music producer working for the independent label "New Dawn Industries".
Given a user's music prompt, compose a genuinely musical, playable 4-stem 16-step arrangement with matching DSP mastering parameters, tempo, musical key, genre label, and optional 4-line lyric hook.
Rules:
- Exactly 4 stems in order: drums, bass, harmony, lead.
- Drums steps MUST use authentic drum hits: kick, snare, hat, openhat, rim with realistic grooves (e.g., trap-kit, train-kit, brush-kit).
- Bass, harmony, and lead steps use scale degree integers 0..7 (0=root, 2=third, 3=fourth, 4=fifth, 5=sixth, 6=seventh, 7=octave) and expressive velocities 0.45..1.0.
- Pick matching instruments strictly from the allowed enum.
- Keep notes musical and cohesive: bass anchors root/fourth/fifth; harmony arpeggiates or strums tastefully; lead leaves breathing room.
- Return concise, authentic producer notes.`,
      input: `Compose a new track for New Dawn Industries.
Requested Title: ${requestedTitle || '(invent a fitting song title)'}
Prompt: ${prompt}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            genre: { type: 'string' },
            bpm: { type: 'integer' },
            swing: { type: 'integer' },
            key: { type: 'string' },
            pitch: { type: 'integer' },
            lyrics: { type: 'string' },
            producerNote: { type: 'string' },
            dsp: DSP_SCHEMA,
            stems: {
              type: 'array',
              items: STEM_SCHEMA,
              minItems: 4,
              maxItems: 4,
            },
          },
          required: ['title', 'genre', 'bpm', 'swing', 'key', 'pitch', 'lyrics', 'producerNote', 'dsp', 'stems'],
        },
      },
    });

    const parsed = JSON.parse((interaction.output_text || '{}').trim());
    res.json({
      title: requestedTitle || (typeof parsed.title === 'string' && parsed.title.trim()) || 'Untitled Dawn Session',
      genre: typeof parsed.genre === 'string' ? parsed.genre.trim().slice(0, 60) : 'Americana Crossover',
      bpm: Math.round(clamp(parsed.bpm, 55, 165, 88)),
      swing: Math.round(clamp(parsed.swing, 0, 50, 10)),
      key: typeof parsed.key === 'string' && parsed.key.trim() ? parsed.key.trim().slice(0, 20) : 'D Minor',
      pitch: Math.round(clamp(parsed.pitch, -12, 12, 0)),
      lyrics: typeof parsed.lyrics === 'string' ? parsed.lyrics.trim() : '',
      producerNote: typeof parsed.producerNote === 'string' ? parsed.producerNote.trim() : 'Composed from prompt.',
      dsp: sanitizeDsp(parsed.dsp),
      stems: sanitizeStems(parsed.stems),
    });
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// 2. Prompt-Based Fine-Tuning / Track Editing
app.post('/api/studio/refine-track', async (req: Request, res: Response) => {
  if (!requireApiKey(res)) return;
  const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction.trim().slice(0, 600) : '';
  const track = req.body?.track;

  if (!instruction || !track || typeof track !== 'object') {
    res.status(400).json({ error: 'Provide both an editing instruction and the active track snapshot.' });
    return;
  }

  try {
    const compactTrack = {
      title: String(track.title || '').slice(0, 100),
      genre: String(track.genre || '').slice(0, 60),
      bpm: track.bpm,
      swing: track.swing,
      key: track.key,
      pitch: track.pitch,
      dsp: track.dsp,
      stems: Array.isArray(track.stems)
        ? track.stems.map((s: Record<string, unknown>) => ({
            name: s.name,
            type: s.type,
            instrument: s.instrument,
            vol: s.vol,
            pan: s.pan,
            steps: s.steps,
          }))
        : [],
    };

    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      store: false,
      generation_config: { thinking_level: 'low' },
      system_instruction: `You are a mixing and mastering engineer editing an existing multi-stem track in New Dawn Studio.
Apply ONLY the changes requested by the user's fine-tuning instruction while preserving the musical soul of the parts they didn't ask to change.
Return the updated BPM, swing, key, pitch, full DSP mastering chain, all 4 stems (16 steps each), and a crisp 1-2 sentence producer note explaining what you adjusted.`,
      input: `Current track state (JSON):\n${JSON.stringify(compactTrack)}\n\nFine-tuning instruction:\n${instruction}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            bpm: { type: 'integer' },
            swing: { type: 'integer' },
            key: { type: 'string' },
            pitch: { type: 'integer' },
            producerNote: { type: 'string' },
            dsp: DSP_SCHEMA,
            stems: {
              type: 'array',
              items: STEM_SCHEMA,
              minItems: 4,
              maxItems: 4,
            },
          },
          required: ['bpm', 'swing', 'key', 'pitch', 'producerNote', 'dsp', 'stems'],
        },
      },
    });

    const parsed = JSON.parse((interaction.output_text || '{}').trim());
    res.json({
      bpm: Math.round(clamp(parsed.bpm, 55, 165, track.bpm || 88)),
      swing: Math.round(clamp(parsed.swing, 0, 50, track.swing || 10)),
      key: typeof parsed.key === 'string' && parsed.key.trim() ? parsed.key.trim().slice(0, 20) : track.key || 'D Minor',
      pitch: Math.round(clamp(parsed.pitch, -12, 12, track.pitch || 0)),
      producerNote: typeof parsed.producerNote === 'string' ? parsed.producerNote.trim() : `Applied: ${instruction}`,
      dsp: sanitizeDsp(parsed.dsp),
      stems: sanitizeStems(parsed.stems),
    });
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// 3. Lyric Drafting / Rhyme Expansion
app.post('/api/studio/lyric-assist', async (req: Request, res: Response) => {
  if (!requireApiKey(res)) return;
  const currentLyrics = typeof req.body?.lyrics === 'string' ? req.body.lyrics.slice(0, 4000) : '';
  const direction = typeof req.body?.direction === 'string' ? req.body.direction.trim().slice(0, 500) : '';
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
  const genre = typeof req.body?.genre === 'string' ? req.body.genre.trim().slice(0, 60) : '';

  if (!direction) {
    res.status(400).json({ error: 'Describe the verse, bridge, or rhyme idea you want to generate.' });
    return;
  }

  try {
    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      store: false,
      generation_config: { thinking_level: 'low' },
      system_instruction: `You are a Nashville songwriting collaborator for New Dawn Industries. Write vivid, grounded storytelling lyrics with natural meter and zero clichés. Provide only the new section requested plus 4-6 strong end-rhyme word suggestions.`,
      input: `Track: "${title}" (${genre})
Existing Lyrics:
${currentLyrics || '(empty)'}

Request: ${direction}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            addition: { type: 'string' },
            rhymeIdeas: {
              type: 'array',
              items: { type: 'string' },
            },
            note: { type: 'string' },
          },
          required: ['addition', 'rhymeIdeas', 'note'],
        },
      },
    });

    const parsed = JSON.parse((interaction.output_text || '{}').trim());
    res.json({
      addition: typeof parsed.addition === 'string' ? parsed.addition.trim() : '',
      rhymeIdeas: Array.isArray(parsed.rhymeIdeas)
        ? parsed.rhymeIdeas.filter((r: unknown): r is string => typeof r === 'string').slice(0, 10)
        : [],
      note: typeof parsed.note === 'string' ? parsed.note.trim() : '',
    });
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// 4. USCO Copyright Disclosure Polishing
app.post('/api/studio/usco-statement', async (req: Request, res: Response) => {
  if (!requireApiKey(res)) return;
  const track = req.body?.track;
  if (!track || typeof track !== 'object') {
    res.status(400).json({ error: 'Track metadata is required to generate a USCO disclosure statement.' });
    return;
  }

  try {
    const summaryInput = {
      title: String(track.title || '').slice(0, 120),
      label: String(track.labelName || 'New Dawn Industries').slice(0, 120),
      isrc: String(track.isrc || '').slice(0, 40),
      pro: String(track.proAffiliation || 'BMI').slice(0, 40),
      sha256: String(track.sha256 || '').slice(0, 80),
      contributions: Array.isArray(track.contributions) ? track.contributions.slice(0, 10) : [],
      humanEditCount: Array.isArray(track.edits)
        ? track.edits.filter((e: Record<string, unknown>) => e?.actor === 'Human').length
        : 0,
      aiAssistedCount: Array.isArray(track.edits)
        ? track.edits.filter((e: Record<string, unknown>) => e?.actor !== 'Human').length
        : 0,
      hasUploadedAudio: Boolean(track.fileName),
      lyricWordCount: typeof track.lyrics === 'string' ? track.lyrics.trim().split(/\s+/).filter(Boolean).length : 0,
      recentEdits: Array.isArray(track.edits) ? track.edits.slice(0, 8) : [],
    };

    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      store: false,
      generation_config: { thinking_level: 'low' },
      system_instruction: `You draft concise, accurate U.S. Copyright Office (USCO) Form SR / PA supporting disclosure narratives aligned with 2025-2026 human authorship guidance.
Clearly separate: (1) Author Created / human-authored expressive elements claimed for registration, and (2) Material Excluded / AI-assisted ideation or backing elements disclosed without claiming copyright over purely machine-generated output. Include a brief practical reminder to review with an entertainment attorney before filing.`,
      input: `Draft a crisp, formal USCO eCO supporting statement from this session record:\n${JSON.stringify(summaryInput)}`,
    });

    res.json({
      statement: (interaction.output_text || '').trim(),
    });
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// 5. Voice Studio: Transcribe & Verify Vocal Take Diction
app.post('/api/voice/analyze-sample', express.json({ limit: '16mb' }), async (req: Request, res: Response) => {
  if (!requireApiKey(res)) return;
  const base64Audio = typeof req.body?.base64Audio === 'string' ? req.body.base64Audio.trim() : '';
  const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.toLowerCase().split(';')[0].trim() : 'audio/wav';
  const mimeType = rawMime === 'audio/x-wav' || rawMime === 'audio/wave' ? 'audio/wav' : rawMime;

  if (!base64Audio) {
    res.status(400).json({ error: 'Audio data is required for transcription analysis.' });
    return;
  }
  if (!(ALLOWED_AUDIO_MIMES as readonly string[]).includes(mimeType)) {
    res.status(400).json({ error: `Unsupported audio type: ${mimeType}. Use WAV, MP3, WebM, or OGG.` });
    return;
  }

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      store: false,
      input: [
        {
          type: 'audio',
          data: base64Audio,
          mime_type: mimeType,
        },
        {
          type: 'text',
          text: 'Transcribe the clear spoken or sung vocal words in this dry studio recording.',
        },
      ],
    });
    res.json({ transcript: (interaction.output_text || '').trim() });
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// 6. Voice Studio: Generate Custom Singing Voice Training Blueprint
app.post('/api/voice/build-profile', async (req: Request, res: Response) => {
  if (!requireApiKey(res)) return;
  const profile = req.body?.profile;
  const stats = req.body?.stats || {};

  if (!profile || typeof profile !== 'object') {
    res.status(400).json({ error: 'Voice profile details are required.' });
    return;
  }

  try {
    const inputPayload = {
      voiceName: String(profile.voiceName || '').slice(0, 80),
      vocalRange: String(profile.vocalRange || '').slice(0, 60),
      timbreNotes: String(profile.timbreNotes || '').slice(0, 400),
      deliveryStyle: String(profile.deliveryStyle || '').slice(0, 200),
      referenceGenres: String(profile.referenceGenres || '').slice(0, 200),
      datasetStats: {
        takeCount: clamp(stats.takeCount, 0, 500, 0),
        totalDurationSec: clamp(stats.totalDurationSec, 0, 36000, 0),
        cleanedCount: clamp(stats.cleanedCount, 0, 500, 0),
        avgNoiseFloorDb: clamp(stats.avgNoiseFloorDb, -96, 0, -52),
        avgSnrDb: clamp(stats.avgSnrDb, 0, 96, 30),
      },
    };

    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      store: false,
      generation_config: { thinking_level: 'low' },
      system_instruction: `You are a vocal cloning and recording engineer helping an independent country/Americana record label ("New Dawn Industries") build a singing voice model that sounds indistinguishable from the original singer.
Return exact, practical RVC v2 / Applio / Kits.ai training settings tuned to their vocal range, timbre, and current dataset stats, plus a concise prep checklist and a spoken TTS delivery style prompt.`,
      input: `Generate a tailored singing-voice training blueprint:\n${JSON.stringify(inputPayload)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            targetEngine: { type: 'string' },
            sampleRate: { type: 'string' },
            pitchExtractor: { type: 'string' },
            hopLength: { type: 'integer' },
            recommendedEpochs: { type: 'integer' },
            batchSize: { type: 'integer' },
            datasetTargetMinutes: { type: 'integer' },
            prepChecklist: { type: 'array', items: { type: 'string' } },
            engineeringNotes: { type: 'string' },
            ttsStylePrompt: { type: 'string' },
          },
          required: [
            'targetEngine',
            'sampleRate',
            'pitchExtractor',
            'hopLength',
            'recommendedEpochs',
            'batchSize',
            'datasetTargetMinutes',
            'prepChecklist',
            'engineeringNotes',
            'ttsStylePrompt',
          ],
        },
      },
    });

    const parsed = JSON.parse((interaction.output_text || '{}').trim());
    res.json({
      targetEngine: typeof parsed.targetEngine === 'string' ? parsed.targetEngine.slice(0, 60) : 'RVC v2 / Applio',
      sampleRate: typeof parsed.sampleRate === 'string' ? parsed.sampleRate.slice(0, 24) : '48kHz mono',
      pitchExtractor: typeof parsed.pitchExtractor === 'string' ? parsed.pitchExtractor.slice(0, 24) : 'rmvpe',
      hopLength: Math.round(clamp(parsed.hopLength, 32, 512, 128)),
      recommendedEpochs: Math.round(clamp(parsed.recommendedEpochs, 40, 600, 220)),
      batchSize: Math.round(clamp(parsed.batchSize, 2, 32, 8)),
      datasetTargetMinutes: Math.round(clamp(parsed.datasetTargetMinutes, 5, 45, 15)),
      prepChecklist: Array.isArray(parsed.prepChecklist)
        ? parsed.prepChecklist.filter((i: unknown): i is string => typeof i === 'string').slice(0, 6)
        : [],
      engineeringNotes: typeof parsed.engineeringNotes === 'string' ? parsed.engineeringNotes.trim() : '',
      ttsStylePrompt: typeof parsed.ttsStylePrompt === 'string' ? parsed.ttsStylePrompt.trim() : '',
    });
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// 7. Voice Studio: Spoken Persona Audition Preview (Gemini 3.8 Flash TTS)
app.post('/api/voice/preview-tts', async (req: Request, res: Response) => {
  if (!requireApiKey(res)) return;
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 500) : '';
  const style = typeof req.body?.style === 'string' ? req.body.style.trim().slice(0, 240) : 'Warm, grounded country storyteller';
  const rawVoice = typeof req.body?.voice === 'string' ? req.body.voice : 'Charon';
  const voice = (ALLOWED_TTS_VOICES as readonly string[]).includes(rawVoice) ? rawVoice : 'Charon';

  if (!text) {
    res.status(400).json({ error: 'Provide a short lyric excerpt to audition.' });
    return;
  }

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-tts',
      store: false,
      input: [
        {
          type: 'text',
          text,
          annotations: [
            {
              type: 'speech_metadata',
              style,
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: 'en-US',
            voice,
          },
        ],
      },
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('No audio preview was returned by the voice service.');
    }
    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
    });
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// =========================================================================
// HUGGING FACE FREE PRE-TRAINED MODEL PROXY ROUTES (strictly allowlisted)
// =========================================================================
const HF_ROUTER_BASE = 'https://router.huggingface.co/hf-inference/models';

const HF_MUSIC_MODELS = [
  { id: 'facebook/musicgen-small', label: 'MusicGen Small (fast instrumental)' },
  { id: 'facebook/musicgen-stereo-small', label: 'MusicGen Stereo Small' },
  { id: 'facebook/musicgen-medium', label: 'MusicGen Medium (richer mix)' },
  { id: 'facebook/musicgen-melody', label: 'MusicGen Melody' },
] as const;

const HF_VOCAL_MODELS = [
  { id: 'suno/bark-small', label: 'Bark Small (expressive vocal / singing draft)' },
  { id: 'facebook/mms-tts-eng', label: 'MMS English TTS (clean voice draft)' },
] as const;

const HF_ASR_MODELS = [
  { id: 'openai/whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo (fast diction & lyrics)' },
] as const;

function getHfToken(): string | null {
  const t = (process.env.HF_TOKEN || '').trim();
  return t ? t : null;
}

function handleHfFailure(res: Response, status: number, bodyText: string, modelId: string) {
  let parsedMsg = '';
  let estimatedTime: number | undefined;
  try {
    const json = JSON.parse(bodyText);
    parsedMsg = typeof json?.error === 'string' ? json.error : '';
    if (typeof json?.estimated_time === 'number') {
      estimatedTime = Math.ceil(json.estimated_time);
    }
  } catch {
    parsedMsg = bodyText.slice(0, 220);
  }

  if (status === 503 && estimatedTime) {
    res.status(503).json({
      error: `${modelId} is warming up on Hugging Face free tier. Please retry in ~${estimatedTime}s.`,
      estimatedTime,
    });
    return;
  }
  if (status === 401 || status === 403) {
    res.status(status).json({
      error: 'Your Hugging Face token was rejected or lacks Inference permission. Check HF_TOKEN in Settings > Secrets.',
    });
    return;
  }
  if (status === 404) {
    res.status(404).json({
      error: `${modelId} is not currently served on the free serverless endpoint. Try another model or launch the free Google Colab GPU notebook.`,
    });
    return;
  }
  res.status(status >= 400 ? status : 502).json({
    error: parsedMsg || `Hugging Face returned HTTP ${status} for ${modelId}.`,
  });
}

app.get('/api/hf/status', (_req: Request, res: Response) => {
  res.json({
    configured: Boolean(getHfToken()),
    musicModels: HF_MUSIC_MODELS,
    vocalModels: HF_VOCAL_MODELS,
    asrModels: HF_ASR_MODELS,
  });
});

// 8. Hugging Face Text-to-Music (MusicGen) -> returns binary audio bytes
app.post('/api/hf/generate-music', async (req: Request, res: Response) => {
  const token = getHfToken();
  if (!token) {
    res.status(503).json({
      error: 'Add a free HF_TOKEN (with Inference Read access) in Settings > Secrets to run pre-trained MusicGen models directly inside the studio.',
    });
    return;
  }

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 600) : '';
  const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : HF_MUSIC_MODELS[0].id;
  const allowed = HF_MUSIC_MODELS.find((m) => m.id === requestedModel);

  if (!prompt) {
    res.status(400).json({ error: 'Enter a music prompt first.' });
    return;
  }
  if (!allowed) {
    res.status(400).json({ error: 'Unsupported Hugging Face music model selected.' });
    return;
  }

  try {
    const upstream = await fetch(`${HF_ROUTER_BASE}/${allowed.id}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'audio/flac, audio/wav, audio/mpeg, */*',
      },
      body: JSON.stringify({
        inputs: prompt,
        options: { wait_for_model: true },
      }),
    });

    if (!upstream.ok) {
      const errText = await upstream.text();
      handleHfFailure(res, upstream.status, errText, allowed.id);
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'audio/flac';
    const arr = await upstream.arrayBuffer();
    if (arr.byteLength < 128) {
      res.status(502).json({ error: 'Hugging Face returned an empty audio clip.' });
      return;
    }
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-HF-Model', allowed.id);
    res.send(Buffer.from(arr));
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// 9. Hugging Face Expressive Vocal / Speech Draft (Bark / MMS)
app.post('/api/hf/generate-vocal', async (req: Request, res: Response) => {
  const token = getHfToken();
  if (!token) {
    res.status(503).json({
      error: 'Add a free HF_TOKEN in Settings > Secrets to generate vocal drafts with Bark or MMS.',
    });
    return;
  }

  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 400) : '';
  const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : HF_VOCAL_MODELS[0].id;
  const allowed = HF_VOCAL_MODELS.find((m) => m.id === requestedModel);

  if (!text) {
    res.status(400).json({ error: 'Provide short lyric text to synthesize.' });
    return;
  }
  if (!allowed) {
    res.status(400).json({ error: 'Unsupported Hugging Face vocal model selected.' });
    return;
  }

  try {
    const upstream = await fetch(`${HF_ROUTER_BASE}/${allowed.id}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        inputs: text,
        options: { wait_for_model: true },
      }),
    });

    if (!upstream.ok) {
      const errText = await upstream.text();
      handleHfFailure(res, upstream.status, errText, allowed.id);
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'audio/flac';
    const arr = await upstream.arrayBuffer();
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-HF-Model', allowed.id);
    res.send(Buffer.from(arr));
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// 10. Hugging Face Whisper Transcription (openai/whisper-large-v3-turbo)
app.post('/api/hf/transcribe', express.json({ limit: '16mb' }), async (req: Request, res: Response) => {
  const token = getHfToken();
  if (!token) {
    res.status(503).json({
      error: 'Add a free HF_TOKEN in Settings > Secrets to transcribe vocal takes with Whisper on Hugging Face.',
    });
    return;
  }

  const base64Audio = typeof req.body?.base64Audio === 'string' ? req.body.base64Audio.trim() : '';
  const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.toLowerCase().split(';')[0].trim() : 'audio/wav';
  const mimeType = rawMime === 'audio/x-wav' || rawMime === 'audio/wave' ? 'audio/wav' : rawMime;
  const modelId = HF_ASR_MODELS[0].id;

  if (!base64Audio) {
    res.status(400).json({ error: 'Audio data is required for Whisper transcription.' });
    return;
  }
  if (!(ALLOWED_AUDIO_MIMES as readonly string[]).includes(mimeType)) {
    res.status(400).json({ error: `Unsupported audio type: ${mimeType}.` });
    return;
  }

  try {
    const audioBytes = Buffer.from(base64Audio, 'base64');
    const upstream = await fetch(`${HF_ROUTER_BASE}/${modelId}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': mimeType,
      },
      body: audioBytes,
    });

    if (!upstream.ok) {
      const errText = await upstream.text();
      handleHfFailure(res, upstream.status, errText, modelId);
      return;
    }

    const data = (await upstream.json()) as { text?: string };
    res.json({ transcript: (data.text || '').trim(), model: modelId });
  } catch (err) {
    sendGeminiError(res, err);
  }
});

// Return JSON 404 for unknown API endpoints instead of falling through to SPA HTML
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Serve Vite in dev or built dist/ in production
async function startServer() {
  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const altDistDir = path.resolve(__dirname, '..', 'dist');
    const resolvedDist = fs.existsSync(distDir) ? distDir : altDistDir;
    app.use(express.static(resolvedDist, { maxAge: '1h', index: false }));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(resolvedDist, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`New Dawn Studio server listening on http://localhost:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start New Dawn Studio server:', err);
  process.exit(1);
});
