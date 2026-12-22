import { readFile } from 'node:fs/promises';

const colors = { info: 32, warn: 33, error: 31 };

export function syncLog(side, level, event, fields = {}) {
  const output = { timestamp: new Date().toISOString(), component: 'conversation-sync', side, level, event, ...fields };
  const stream = level === 'info' ? process.stdout : process.stderr;
  const line = JSON.stringify(output);
  stream.write(stream.isTTY && !Object.hasOwn(process.env, 'NO_COLOR')
    ? `\x1b[${colors[level]}m${line}\x1b[0m\n` : line + '\n');
}

export async function readAckReceipt(filePath) {
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return {};
    throw error;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      syncLog('pi', 'warn', 'ack_corrupt', { reason: 'not_object' });
      return {};
    }
    return parsed;
  } catch {
    syncLog('pi', 'warn', 'ack_corrupt', { reason: 'invalid_json' });
    return {};
  }
}

function validSequenceSet(list, maxSequence) {
  if (!Array.isArray(list)) return new Set();
  const bounded = typeof maxSequence === 'number' && Number.isFinite(maxSequence);
  return new Set(list.filter(sequence =>
    Number.isSafeInteger(sequence) && sequence > 0 && (!bounded || sequence <= maxSequence)));
}

export function acknowledgedSequences(receipt, stream, maxSequence) {
  if (receipt?.stream !== stream) return new Set();
  return validSequenceSet(receipt.acknowledged, maxSequence);
}

export function conflictSequences(receipt, stream, maxSequence) {
  if (receipt?.stream !== stream) return new Set();
  return validSequenceSet(receipt.conflicts, maxSequence);
}
