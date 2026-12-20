const colors = { info: 32, warn: 33, error: 31 };

export function syncLog(side, level, event, fields = {}) {
  const output = { timestamp: new Date().toISOString(), component: 'conversation-sync', side, level, event, ...fields };
  const stream = level === 'info' ? process.stdout : process.stderr;
  const line = JSON.stringify(output);
  stream.write(stream.isTTY && !Object.hasOwn(process.env, 'NO_COLOR')
    ? `\x1b[${colors[level]}m${line}\x1b[0m\n` : line + '\n');
}

export function acknowledgedSequences(receipt, stream) {
  if (receipt?.stream !== stream || !Array.isArray(receipt.acknowledged)) return new Set();
  return new Set(receipt.acknowledged.filter(sequence => Number.isSafeInteger(sequence) && sequence > 0));
}
