import { useEffect, useRef, useState } from 'react';
import type { Conversation, Message } from '../contracts';

type Snapshot = { paired: boolean; revision: number; conversation?: Conversation; messages?: Message[]; maxRecordSeconds?: number };
export class PairError extends Error {}

export async function companionRequest<T>(action: string, token: string, body?: unknown, revision = -1, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/companion?action=' + action, {
    method: 'POST', signal, headers: { 'X-Pair-Token': token, 'X-Revision': String(revision) },
    body: body instanceof FormData ? body : JSON.stringify(body ?? {}),
  });
  const result = await response.json();
  if (response.status === 403) throw new PairError(result.error.message);
  if (!response.ok) throw new Error(result.error?.message || 'Không kết nối được thiết bị chính.');
  return result;
}

export function useCompanion(onChange: (data: Snapshot) => void) {
  const [token, setToken] = useState('');
  const [paired, setPaired] = useState(false);
  const [problem, setProblem] = useState('');
  const [code, setCode] = useState('');
  const revision = useRef(-1);
  const connecting = useRef(false);
  const active = useRef('');
  const receive = useRef(onChange);
  receive.current = onChange;

  function reset(next = '', pin = '') {
    active.current = next;
    revision.current = -1;
    setToken(next);
    setPaired(false);
    setCode(pin);
    setProblem('');
  }

  async function connect(input: { code: string } | { conversationId: string | null }) {
    if (connecting.current) return;
    connecting.current = true;
    try {
      const data = await companionRequest<{ token: string; code?: string }>('code' in input ? 'pair' : 'invite', '', input);
      reset(data.token, data.code);
    } catch (e) { setProblem(e instanceof PairError ? e.message : 'Không thể ghép thiết bị. Hãy thử lại.'); }
    finally { connecting.current = false; }
  }

  function disconnect() {
    if (token) void companionRequest('disconnect', token).catch(() => {});
    reset();
  }

  async function exchange(action: 'sync' | 'send', body?: unknown) {
    try {
      const data = await companionRequest<Snapshot>(action, token, body, action === 'sync' ? revision.current : -1);
      if (active.current !== token) return false;
      setProblem('');
      setPaired(data.paired);
      if (data.paired) setCode('');
      if (data.revision > revision.current) {
        revision.current = data.revision;
        receive.current(data);
      }
      return true;
    } catch (e) {
      if (active.current !== token) return false;
      if (e instanceof PairError) reset();
      setProblem(e instanceof PairError ? e.message : action === 'send' ? 'Chưa gửi được. Hãy thử lại.' : 'Đang kết nối lại…');
      return false;
    }
  }
  useEffect(() => {
    if (!token) return;
    const release = () => {
      if (token === active.current) {
        void fetch('/api/companion?action=disconnect', {
          method: 'POST', keepalive: true, headers: { 'X-Pair-Token': token },
        }).catch(() => {});
      }
    };
    window.addEventListener('pagehide', release);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      await exchange('sync');
      if (!stopped) timer = setTimeout(poll, 1000);
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); window.removeEventListener('pagehide', release); };
  }, [token]);

  return { token, paired, code, problem, connect, disconnect, send: (body: unknown) => exchange('send', body) };
}
