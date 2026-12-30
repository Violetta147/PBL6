import { useEffect, useRef, useState } from 'react';
import type { Conversation, Message } from '../contracts';
import type { LiveGlossItem } from '../components/LiveSigningCard';

export type LiveState = {
  session: string | null; connected: boolean; running: boolean; draining: boolean;
  state: string; glosses: LiveGlossItem[];
};
type Snapshot = { paired: boolean; revision: number; conversation?: Conversation; messages?: Message[];
  maxRecordSeconds?: number; live?: LiveState; textToSign?: boolean; signPlaybackNotice?: string };
export type Invitation = { code: string; url: string; expires: number; email: boolean; publicLink: boolean };
type Connect = { code: string } | { secret: string } | { conversationId: string | null; automatic?: boolean };
export class PairError extends Error {}
export class CompanionRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

export async function companionRequest<T>(action: string, token: string, body?: unknown, revision = -1, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/companion?action=' + action, {
    method: 'POST', signal: signal ?? AbortSignal.timeout(15000), headers: { 'X-Pair-Token': token, 'X-Revision': String(revision) },
    body: body instanceof FormData ? body : JSON.stringify(body ?? {}),
  });
  const result = await response.json();
  if (response.status === 403) throw new PairError(result.error.message);
  if (!response.ok) throw new CompanionRequestError(result.error?.message || 'Không kết nối được thiết bị chính.', response.status, result.error?.code);
  return result;
}

export function useCompanion(onChange: (data: Snapshot, continuous: boolean) => void) {
  const [token, setToken] = useState('');
  const [paired, setPaired] = useState(false);
  const [problem, setProblem] = useState('');
  const [invite, setInvite] = useState<Invitation>();
  const [mail, setMail] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [textToSign, setTextToSign] = useState(false);
  const [signPlaybackNotice, setSignPlaybackNotice] = useState<string>();
  const lastSync = useRef(0);
  const [live, setLive] = useState<LiveState>();
  const relay = useRef<{ live: LiveState } | null>(null);
  const revision = useRef(-1);
  const sequence = useRef(0);
  const active = useRef('');
  const receive = useRef(onChange);
  receive.current = onChange;

  function reset(next = '', invitation?: Invitation) {
    active.current = next;
    revision.current = -1;
    lastSync.current = 0;
    setTextToSign(false);
    setSignPlaybackNotice(undefined);
    setToken(next);
    setPaired(false);
    setInvite(invitation);
    setMail('');
    setLive(undefined);
    setProblem('');
  }

  async function email(key = active.current) {
    setMail('Đang gửi…');
    try {
      await companionRequest('email', key);
      if (active.current === key) setMail('Đã chuyển lời mời cho dịch vụ email.');
    } catch (error) {
      if (active.current === key) setMail(error instanceof Error ? error.message : 'Chưa gửi được email.');
    }
  }

  async function connect(input: Connect) {
    const request = ++sequence.current;
    setConnecting(true);
    try {
      const kiosk = 'conversationId' in input;
      const data = await companionRequest<Invitation & { token: string; skipped?: boolean }>(kiosk ? 'invite' : 'pair', '', input);
      if (data.skipped) return;
      if (request !== sequence.current) {
        void companionRequest('disconnect', data.token).catch(() => {});
        return;
      }
      reset(data.token, kiosk ? data : undefined);
      if (kiosk && input.automatic && data.email) void email(data.token);
    } catch (e) {
      if (request === sequence.current) setProblem(e instanceof PairError ? e.message : 'Không thể ghép thiết bị. Hãy thử lại.');
    } finally { if (request === sequence.current) setConnecting(false); }
  }

  function disconnect() {
    sequence.current++;
    setConnecting(false);
    if (active.current) void companionRequest('disconnect', active.current).catch(() => {});
    reset();
  }

  async function exchange(action: 'sync' | 'send', body?: unknown, reportError = false) {
    const key = active.current;
    if (!key || key !== token) return false;
    try {
      const data = await companionRequest<Snapshot>(action, key, body, action === 'sync' ? revision.current : -1);
      if (active.current !== key) return false;
      setProblem('');
      if (data.paired) { setPaired(true); setInvite(undefined); }
      if (data.live) setLive(data.live);
      setTextToSign(data.textToSign === true);
      setSignPlaybackNotice(data.signPlaybackNotice);
      const continuous = lastSync.current > 0 && Date.now() - lastSync.current < 4500 && !document.hidden;
      if (action === 'sync') lastSync.current = document.hidden ? 0 : Date.now();
      if (data.revision > revision.current) {
        revision.current = data.revision;
        receive.current(data, continuous);
      }
      return true;
    } catch (e) {
      if (active.current !== key) return false;
      if (e instanceof PairError) {
        const wasPaired = paired;
        reset();
        if (wasPaired) setProblem(e.message);
        return false;
      }
      if (action === 'sync') lastSync.current = 0;
      if (reportError) throw e;
      setProblem(action === 'send' ? 'Chưa gửi được. Hãy thử lại.' : 'Đang kết nối lại…');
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
        reset();
      }
    };
    window.addEventListener('pagehide', release);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (token !== active.current) return;
      await exchange('sync', relay.current ? { live: relay.current.live } : {});
      if (!stopped) timer = setTimeout(poll, 900);
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); window.removeEventListener('pagehide', release); };
  }, [token]);

  return { token, paired, invite, problem, connect, connecting, disconnect, live, relay, mail,
    email: () => email(), textToSign, signPlaybackNotice,
    send: (body: unknown, reportError?: boolean) => exchange('send', body, reportError) };
}
