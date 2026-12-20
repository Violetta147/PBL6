'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SignGloss, SignSentence } from '../contracts';
import { LiveGlossPicker, type LiveGlossItem } from './LiveSigningCard';
import { translateGlosses } from '../lib/glossTranslation';
import { draftWarningText, VIT5_DRAFT_MODEL, type NeuralDraft } from '../lib/signTranslation';
import type { SlrTopCandidate } from '../lib/slrClient';

type Draft = { fingerprint: string; metadata: Omit<SignSentence, 'confirmedAt'>; notices?: string[] };
export function glossFingerprint(items: SignGloss[]): string {
  return JSON.stringify(items.map(g => [g.segmentId, g.utteranceId, g.labelId, g.label, g.status]));
}

export function SentenceSigningCard({ running, glosses, sessionId, autoReadyIds, autoCreate, pendingRecognition,
  onFinish, onPickCandidate, onDropGloss, onDiscard, onSend, onEditFocus, onHideKeyboard, autoSpeak, keyboardOpen,
}: {
  running: boolean; glosses: LiveGlossItem[]; sessionId: string | null; autoReadyIds: string[]; autoCreate: boolean;
  pendingRecognition: boolean; autoSpeak: boolean; keyboardOpen: boolean;
  onFinish: (utteranceId: string) => Promise<void>;
  onPickCandidate: (id: string, candidate: SlrTopCandidate) => void;
  onDropGloss: (id: string) => void; onDiscard: (ids: string[]) => void;
  onSend: (text: string, items: SignGloss[], metadata: SignSentence) => Promise<boolean>;
  onEditFocus: (editing: boolean) => void; onHideKeyboard: () => void;
}) {
  const uid = glosses[0]?.utteranceId;
  const items = useMemo(() => glosses.filter(g => g.utteranceId === uid), [glosses, uid]);
  const fingerprint = glossFingerprint(items);
  const current = useRef({ items, fingerprint }); current.current = { items, fingerprint };
  const [result, setResult] = useState<Draft | null>(null);
  const [sentence, setSentence] = useState('');
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [editingGlosses, setEditingGlosses] = useState(false);
  const operation = useRef(0);
  const draftRequest = useRef<AbortController | null>(null);
  const sendingRef = useRef(false);
  const held = useRef(new Set<string>());
  const attempted = useRef(new Set<string>());
  const cacheKey = `pbl6.gloss.draft.${sessionId ?? 'idle'}.${uid ?? 'empty'}`;
  const cacheLoaded = useRef('');

  useEffect(() => {
    operation.current += 1;
    setBusy(false); setDrafting(false); setResult(null); setSentence(''); setError(''); setEditingGlosses(false);
    cacheLoaded.current = cacheKey;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const saved = JSON.parse(raw);
        const model = saved.result?.metadata?.model;
        if (saved.fingerprint === fingerprint && (model === 'local-gloss' || model === 'local-gloss-rules' || model === VIT5_DRAFT_MODEL) && typeof saved.sentence === 'string') {
          saved.result.fingerprint = fingerprint;
          setResult(saved.result); setSentence(saved.sentence);
        }
      }
    } catch { /* The in-memory draft remains available if browser storage is unavailable. */ }
    return () => {
      operation.current += 1;
      draftRequest.current?.abort();
      draftRequest.current = null;
    };
  }, [fingerprint, cacheKey]);

  useEffect(() => {
    if (cacheLoaded.current !== cacheKey || (result && result.fingerprint !== fingerprint)) return;
    try { localStorage.setItem(cacheKey, JSON.stringify({ fingerprint, result, sentence })); }
    catch { /* The page retains the unsaved draft. */ }
  }, [cacheKey, fingerprint, result, sentence]);

  const [manualReady, setManualReady] = useState<string | null>(null);
  const createDraft = useCallback(async () => {
    const source = current.current;
    if (!source.items.length || source.items.some(g => g.lowConfidence) || sendingRef.current || draftRequest.current) return;
    const seq = ++operation.current;
    const glossText = source.items.map(item => item.label).join(' ').trim();
    const ids = source.items.map(item => item.labelId);
    const translation = translateGlosses(ids);
    let generatedText = translation.status === 'invalid' ? glossText : translation.text;
    let model = translation.status === 'invalid' ? 'local-gloss' : 'local-gloss-rules';
    const notices: string[] = [];
    if (translation.status !== 'invalid' && ids.length <= 100) {
      const controller = new AbortController();
      draftRequest.current = controller;
      setDrafting(true); setError('');
      let draft: NeuralDraft = { status: 'unavailable' };
      try {
        const response = await fetch('/api/sign-translation', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5500)]),
        });
        if (response.ok) draft = await response.json();
      } catch { /* The offline draft is already available. */ }
      if (draftRequest.current === controller) draftRequest.current = null;
      if (seq !== operation.current || source.fingerprint !== current.current.fingerprint) return;
      setDrafting(false);
      if (draft.status === 'translated') {
        generatedText = draft.text;
        model = VIT5_DRAFT_MODEL;
        notices.push(...draft.warnings.map(warning => draftWarningText[warning]));
      } else if (draft.status === 'abstain') {
        notices.push('ViT5 không tạo câu cho chuỗi gloss này. Hãy kiểm tra bản nháp theo quy tắc.');
      } else if (draft.status === 'unavailable') {
        notices.push('ViT5 hiện không khả dụng. Đang dùng bản nháp theo quy tắc.');
      }
    }
    setError(''); setEditingGlosses(false);
    setResult({
      fingerprint: source.fingerprint,
      notices,
      metadata: {
        sourceGlossText: glossText,
        generatedText,
        model,
        requestId: seq.toString(),
      },
    });
    setSentence(generatedText);
  }, []);

  const finishAndDraft = useCallback(async () => {
    if (!uid) return;
    setBusy(true); setError('');
    try {
      await onFinish(uid);
      setManualReady(cacheKey);
    } catch (e) {
      if (cacheLoaded.current === cacheKey) setError(e instanceof Error ? e.message : 'Chưa chốt được lượt ký.');
    } finally {
      if (cacheLoaded.current === cacheKey) setBusy(false);
    }
  }, [uid, onFinish, cacheKey]);

  useEffect(() => {
    if (manualReady !== cacheKey) return;
    setManualReady(null);
    // Finish merges the authoritative turn before this effect reads the glosses.
    void createDraft();
  }, [manualReady, cacheKey, createDraft]);

  useEffect(() => {
    if (!uid || !autoReadyIds.includes(uid)) return;
    if (items.some(g => g.lowConfidence)) {
      held.current.add(uid);
      try { localStorage.setItem(cacheKey + '.held', '1'); } catch {}
      return;
    }
    try { if (localStorage.getItem(cacheKey + '.held') === '1') held.current.add(uid); } catch {}
    if (!autoCreate || held.current.has(uid) || attempted.current.has(uid) || result || busy || drafting || pendingRecognition) return;
    attempted.current.add(uid); void createDraft();
  }, [uid, fingerprint, items, autoReadyIds, autoCreate, result, busy, drafting, pendingRecognition, createDraft, cacheKey]);

  const send = async () => {
    if (sendingRef.current || !result || result.fingerprint !== current.current.fingerprint || !sentence.trim() || busy || drafting) return;
    sendingRef.current = true; setSending(true); setError('');
    const source = current.current;
    try {
      const ok = await onSend(sentence.trim(), source.items, { ...result.metadata, confirmedAt: new Date().toISOString() });
      if (!ok) { setError('Chưa lưu được câu. Nội dung vẫn còn, hãy thử gửi lại.'); return; }
      try { localStorage.removeItem(cacheKey); localStorage.removeItem(cacheKey + '.held'); } catch {}
      setResult(null); setSentence(''); onEditFocus(false); onHideKeyboard();
    } finally { sendingRef.current = false; setSending(false); }
  };
  const unclear = items.some(g => g.lowConfidence);
  const review = !!result && !editingGlosses;
  const groups = new Set(glosses.map(g => g.utteranceId)).size;
  const button = 'min-h-[44px] rounded-xl border px-3 py-2 text-[16px] font-semibold disabled:opacity-45 cursor-pointer';

  return <article aria-label="Thẻ đang ký trực tiếp" data-testid="live-signing-card" className="w-full rounded-2xl border border-slate-200 shadow-sm bg-white p-3 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-[13px] font-bold uppercase text-[#273D53]" role="status">
        {busy ? 'Đang chốt lượt ký…' : drafting ? 'Đang dịch lượt ký…' : review ? 'Kiểm tra bản nháp' : unclear ? 'Chờ chỉnh · Chưa gửi' : running ? 'Đang ký trực tiếp' : 'Bản nháp · Chưa gửi'}
        {groups > 1 ? ` · ${groups} câu đang chờ` : ''}
      </span>
      <span className="text-[13px] font-semibold text-[#087A47]">Loa tự động: {autoSpeak ? 'Bật' : 'Tắt'}</span>
      {keyboardOpen && <button type="button" onClick={onHideKeyboard} className="min-h-[44px] rounded-lg border border-[#BAC5D0] px-3 text-[14px] font-semibold">Ẩn bàn phím</button>}
    </div>
    {review ? <div className="flex flex-wrap gap-2" aria-label="Gloss nguồn">{items.map(g => <span key={g.segmentId} className="rounded-lg bg-[#DDF7E9] px-2 py-1 text-[18px] text-[#0B6B45]">{g.label}</span>)}</div>
      : <LiveGlossPicker glosses={items} onPickCandidate={onPickCandidate} onDropGloss={sending ? undefined : onDropGloss} emptyText="Chưa có từ nhận dạng." />}
    {review && <textarea aria-label="Bản nháp từ các gloss đã duyệt" data-testid="sign-sentence-input" rows={2} maxLength={2000} value={sentence} disabled={sending}
      onFocus={() => onEditFocus(true)} onChange={e => setSentence(e.target.value)}
      className="min-h-[72px] max-h-[120px] w-full resize-y rounded-xl border-2 border-[#273D53] bg-[#F5F7F9] p-2 text-[20px] leading-snug outline-none" />}
    {review && result?.notices?.map(notice => <p key={notice} className="text-[14px] text-amber-800">{notice}</p>)}
    {error && <p role="alert" className="text-[14px] text-[#B91C1C]">{error}</p>}
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E2E8F0] pt-2">
      {items.length > 0 && <button type="button" disabled={busy || sending} className={`${button} border-[#B54239] text-[#A8322A]`} onClick={() => { operation.current += 1; draftRequest.current?.abort(); onDiscard(items.map(g => g.segmentId)); onEditFocus(false); onHideKeyboard(); }}>Bỏ bản nháp</button>}
      {review ? <>
        <button type="button" disabled={sending} className={`${button} border-[#BAC5D0]`} onClick={() => { setEditingGlosses(true); onEditFocus(false); onHideKeyboard(); }}>Sửa từ</button>
        <button type="button" data-testid="sign-sentence-send" disabled={sending || drafting || !sentence.trim()} onClick={() => void send()} className={`${button} border-teal-700 bg-teal-700 text-white`}>{sending ? 'Đang gửi…' : 'Gửi câu'}</button>
      </> : <button type="button" data-testid="slr-save-message-button" disabled={!items.length || unclear || busy || drafting || sending || pendingRecognition} onClick={() => void finishAndDraft()} className={`${button} border-teal-700 bg-teal-700 text-white`}>{busy || drafting ? 'Đang xử lý…' : 'Kết thúc câu'}</button>}
    </div>
  </article>;
}
