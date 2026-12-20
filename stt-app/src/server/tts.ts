import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AppError } from './errors';

const execFileAsync = promisify(execFile);

export type TtsEngine = 'edge-tts' | 'piper';
export type TtsResult = {
  bytes: Uint8Array;
  contentType: 'audio/mpeg' | 'audio/wav';
  engine: TtsEngine;
};

const MAX_CACHE_ENTRIES = 64;
const cache = new Map<string, TtsResult>();

function resolvePython(): string {
  const configured = process.env.PBL6_TTS_PYTHON?.trim();
  if (configured) return configured;
  const ttsVenv = join(homedir(), '.local', 'share', 'pbl6-tts', 'venv', 'bin', 'python');
  if (existsSync(ttsVenv)) return ttsVenv;
  const piVenv = join(homedir(), 'pbl6-venv', 'bin', 'python');
  if (existsSync(piVenv)) return piVenv;
  return 'python3';
}

function resolvePiperModel(): string {
  const configured = process.env.PBL6_PIPER_MODEL?.trim();
  if (configured) return configured;
  return join(homedir(), '.local', 'share', 'pbl6-tts', 'vi_VN-vais1000-medium.onnx');
}

function getCached(key: string): TtsResult | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function setCached(key: string, value: TtsResult): void {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

async function runEdgeTts(pythonBin: string, text: string): Promise<TtsResult> {
  const voice = process.env.PBL6_EDGE_TTS_VOICE?.trim() || 'vi-VN-HoaiMyNeural';
  const outPath = join(tmpdir(), `pbl6-edge-${randomUUID()}.mp3`);
  try {
    await execFileAsync(
      pythonBin,
      ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', outPath],
      { timeout: 4500, maxBuffer: 1024 * 1024 }
    );
    const buf = await readFile(outPath);
    if (!buf.length) throw new Error('empty_edge_tts');
    return { bytes: new Uint8Array(buf), contentType: 'audio/mpeg', engine: 'edge-tts' };
  } finally {
    await rm(outPath, { force: true }).catch(() => {});
  }
}

async function runPiperTts(pythonBin: string, modelPath: string, text: string): Promise<TtsResult> {
  if (!existsSync(modelPath)) {
    throw new Error('piper_model_missing');
  }
  const outPath = join(tmpdir(), `pbl6-piper-${randomUUID()}.wav`);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        pythonBin,
        ['-m', 'piper', '--model', modelPath, '--output_file', outPath],
        { timeout: 8000, maxBuffer: 1024 * 1024 },
        error => {
          if (error) reject(error);
          else resolve();
        }
      );
      child.stdin?.end(text + '\n', 'utf8');
    });
    const buf = await readFile(outPath);
    if (!buf.length) throw new Error('empty_piper_tts');
    return { bytes: new Uint8Array(buf), contentType: 'audio/wav', engine: 'piper' };
  } finally {
    await rm(outPath, { force: true }).catch(() => {});
  }
}

export async function synthesizeSpeech(rawText: unknown): Promise<TtsResult> {
  if (typeof rawText !== 'string') {
    throw new AppError('tts_invalid_text', 'Nội dung đọc không hợp lệ.', 400);
  }
  const text = rawText.trim().replace(/\s+/g, ' ');
  if (!text || text.length > 500) {
    throw new AppError('tts_invalid_text', 'Nội dung đọc phải từ 1 đến 500 ký tự.', 400);
  }

  const forcedEngine = process.env.PBL6_TTS_ENGINE?.trim();
  const cacheKey = `${forcedEngine ?? 'auto'}:${text}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const pythonBin = resolvePython();
  const piperModel = resolvePiperModel();
  const started = Date.now();

  if (forcedEngine !== 'piper') {
    try {
      const result = await runEdgeTts(pythonBin, text);
      setCached(cacheKey, result);
      console.info(JSON.stringify({ component: 'tts', level: 'info', engine: result.engine, durationMs: Date.now() - started }));
      return result;
    } catch (error) {
      const code = error instanceof Error ? error.name : 'unknown';
      console.warn(JSON.stringify({ component: 'tts', level: 'warn', event: 'edge_tts_fallback', code }));
    }
  }

  try {
    const result = await runPiperTts(pythonBin, piperModel, text);
    setCached(cacheKey, result);
    console.info(JSON.stringify({ component: 'tts', level: 'info', engine: result.engine, durationMs: Date.now() - started }));
    return result;
  } catch (error) {
    const code = error instanceof Error ? error.message : 'unknown';
    console.warn(JSON.stringify({ component: 'tts', level: 'warn', event: 'tts_unavailable', code }));
    throw new AppError('tts_unavailable', 'Thiết bị chưa có bộ đọc tiếng Việt.', 503);
  }
}

export function clearTtsCacheForTest(): void {
  cache.clear();
}
