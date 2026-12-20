'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Conversation, Message, MessageSource } from '../../src/contracts';
import type { BiAnalyticsPayload, ConversationListItem, TopicId } from '../../src/server/adminAnalytics';
import { formatUserFacingState, type SlrSnapshot } from '../../src/lib/slrClient';
import s from './admin.module.css';
import { Access, action, Operations, Gmail } from './Access';
import {
  DailyTrendChart,
  DepthBarChart,
  DeviceFpsChart,
  HourlyHeatmap,
  SparklineChart,
  TopicDonutChart,
} from './Charts';
import type { User } from '../../src/server/admin';

type ConversationStats = {
  conversationStatsAvailable?: true;
  conversations: number;
  messages: number;
  sources: Record<MessageSource, number>;
  days: { date: string; messages: number; sign: number }[];
  bi?: BiAnalyticsPayload;
};
type Overview = { device: string } & (ConversationStats | { conversationStatsAvailable: false });
type Detail = {
  conversation: Conversation & { topic?: TopicId; topicLabel?: string };
  messages: Message[];
};
type PaginatedConversations = {
  items: ConversationListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  generatedAt: string;
  syncStatus?: SyncStatusSummary;
};
type SyncChangeKind = 'create' | 'message' | 'rename' | 'delete';
type ReceivedChangeItem = {
  id: string;
  sequence: number;
  kind: SyncChangeKind;
  conversationId: string | null;
  title: string;
  deleted: boolean;
  sources: MessageSource[];
  time: string;
  receivedAt: string;
};
type SyncStatusSummary = {
  lastReceivedAt: string | null;
  totalReceipts: number;
  activeConversations: number;
  deletedConversations: number;
};
type PaginatedChanges = {
  items: ReceivedChangeItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  syncStatus: SyncStatusSummary;
};
type SyncIntervalStatus = {
  configured: boolean;
  reachable: boolean;
  status: 'applied' | 'pending' | 'unconfigured' | 'unreachable';
  desiredSec: number | null;
  desiredChangeId: string | null;
  requestedAt: string | null;
  appliedSec: number | null;
  appliedChangeId: string | null;
  appliedAt: string | null;
};
type Device = SlrSnapshot & {
  pose_fps?: number;
  turnCount?: number;
  vision_status?: 'online' | 'offline' | 'unknown';
  checkedAt?: number;
};
type Sample = { time: number; camera: number; pose: number | undefined };
type Tab = 'overview' | 'history' | 'device' | 'events' | 'accounts' | 'audit';
type Toast = { id: number; message: string; tone: 'info' | 'error' };

const sources: Record<MessageSource, string> = {
  sign: 'Ký hiệu',
  voice: 'Giọng nói',
  keyboard: 'Bàn phím',
  external: 'Nguồn ngoài',
};

const changeKinds: Record<SyncChangeKind, string> = {
  create: 'Tạo hội thoại',
  message: 'Thêm tin nhắn',
  rename: 'Đổi tên',
  delete: 'Xóa hội thoại',
};

const syncIntervalOptions = [
  { value: 30, label: '30 giây' },
  { value: 60, label: '1 phút' },
  { value: 120, label: '2 phút' },
  { value: 300, label: '5 phút (mặc định)' },
  { value: 600, label: '10 phút' },
  { value: 900, label: '15 phút' },
  { value: 1800, label: '30 phút' },
];

const tabs: Record<Tab, string> = {
  overview: 'Tổng quan',
  history: 'Hội thoại',
  device: 'Thiết bị',
  events: 'Lịch sử & cảnh báo',
  accounts: 'Tài khoản quản trị',
  audit: 'Nhật ký',
};

const topicOptions: Array<{ value: '' | TopicId; label: string }> = [
  { value: '', label: 'Tất cả chủ đề' },
  { value: 'navigation', label: 'Hỏi đường & di chuyển' },
  { value: 'food_service', label: 'Ăn uống & dịch vụ' },
  { value: 'study_admin', label: 'Học tập & hành chính' },
  { value: 'emergency_health', label: 'Hỗ trợ khẩn cấp & y tế' },
  { value: 'daily_chat', label: 'Giao tiếp thường nhật' },
  { value: 'other', label: 'Chủ đề khác' },
];

const timestamp = (value: string | number) =>
  new Date(value).toLocaleString('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
const count = (value?: number) => value?.toLocaleString('vi-VN') ?? '—';
const pageSize = 12;
const receivedOnly = process.env.NEXT_PUBLIC_ADMIN_ONLY === '1';
const conversationsEndpoint = receivedOnly ? '/api/admin/conversation-sync' : '/api/conversations';

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', ...init });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error?.message ?? 'Không tải được dữ liệu.');
  return body as T;
}
const json = (method: string, body: object): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Hãy thử lại.');

function formatVnClock(now: Date): { time: string; date: string } {
  const time = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);
  const rawDate = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(now);
  const date = rawDate.charAt(0).toUpperCase() + rawDate.slice(1);
  return { time, date };
}

function formatDelta(deltaPct: number | null, suffix = '% vs kỳ trước'): { text: string; trend: 'up' | 'down' | 'flat' } {
  if (deltaPct === null) return { text: 'Mới trong kỳ', trend: 'flat' };
  if (deltaPct > 0) return { text: `+${deltaPct}${suffix}`, trend: 'up' };
  if (deltaPct < 0) return { text: `${deltaPct}${suffix}`, trend: 'down' };
  return { text: `0${suffix}`, trend: 'flat' };
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <article className={s.metric}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  );
}

export default function Admin() {
  return <Access>{user => <Dashboard key={user.name} user={user} />}</Access>;
}

const icons: Record<Tab, string> = {
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  history: 'M4 4h16v13H9l-5 4z M8 9h8 M8 13h5',
  device: 'M3 4h18v13H3z M12 17v4 M8 21h8 M6 11h3l2-4 3 7 2-3h2',
  events: 'M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v5l3 2',
  accounts: 'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M3 20a7 6 0 0 1 14 0 M17 5a4 4 0 0 1 0 7 M19 15q3 1 3 5',
  audit: 'M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h4',
};

function Dashboard({ user }: { user: User }) {
  const [tab, setTab] = useState<Tab>('overview');
  const [revision, setRevision] = useState(0);
  const available = Object.keys(tabs) as Tab[];
  const dialog = useRef<HTMLDialogElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const personal = useRef<HTMLDivElement>(null);
  const [profile, setProfile] = useState(false);

  // Toast queue
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastHover = useRef(false);
  const notify = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts(prev => [...prev.slice(-3), { id, message, tone }]);
  }, []);

  useEffect(() => {
    if (!toasts.length) return;
    const timer = setInterval(() => {
      if (!toastHover.current) {
        setToasts(prev => prev.slice(1));
      }
    }, 4200);
    return () => clearInterval(timer);
  }, [toasts.length]);

  useEffect(() => {
    if (!profile) return;
    function outside(e: PointerEvent) {
      if (!personal.current?.contains(e.target as Node)) setProfile(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setProfile(false);
        personal.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [profile]);

  const [linked, setLinked] = useState(user.hasEmail);
  useEffect(() => setLinked(user.hasEmail), [user.hasEmail]);
  useEffect(() => {
    function readTab() {
      const target = location.hash.slice(1) as Tab;
      if (target.includes('=')) return;
      setTab(Object.hasOwn(tabs, target) ? target : 'overview');
      setNotice('');
      setProfile(false);
    }
    readTab();
    window.addEventListener('hashchange', readTab);
    return () => window.removeEventListener('hashchange', readTab);
  }, []);

  // Overview BI filters
  const [overview, setOverview] = useState<Overview>();
  const [period, setPeriod] = useState<string>('7');
  const [biFrom, setBiFrom] = useState('');
  const [biTo, setBiTo] = useState('');
  const [biTopic, setBiTopic] = useState<TopicId | null>(null);
  const [biHour, setBiHour] = useState<number | null>(null);
  const [vnClock, setVnClock] = useState<{ time: string; date: string } | null>(null);

  useEffect(() => {
    setVnClock(formatVnClock(new Date()));
    const timer = window.setInterval(() => {
      setVnClock(formatVnClock(new Date()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Conversations server-side pagination & filters
  const [historyView, setHistoryView] = useState<'list' | 'changes'>('list');
  const [convData, setConvData] = useState<PaginatedConversations>();
  const [convLoading, setConvLoading] = useState(false);
  const [changesData, setChangesData] = useState<PaginatedChanges>();
  const [changesLoading, setChangesLoading] = useState(false);
  const [changeKind, setChangeKind] = useState<'' | SyncChangeKind>('');
  const [changeSource, setChangeSource] = useState<'' | MessageSource>('');
  const [changeFrom, setChangeFrom] = useState('');
  const [changeTo, setChangeTo] = useState('');
  const [changesPage, setChangesPage] = useState(1);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [convTopic, setConvTopic] = useState<'' | TopicId>('');
  const [convSource, setConvSource] = useState<'' | MessageSource>('');
  const [convFrom, setConvFrom] = useState('');
  const [convTo, setConvTo] = useState('');
  const [convHour, setConvHour] = useState<string>('');
  const [convDepth, setConvDepth] = useState<string>('');
  const [convSort, setConvSort] = useState<string>('updated_desc');
  const [page, setPage] = useState(1);

  const [detail, setDetail] = useState<Detail>();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Device telemetry & remote sync interval
  const [base, setBase] = useState('');
  const [monitoring, setMonitoring] = useState(true);
  const [device, setDevice] = useState<Device>();
  const [connection, setConnection] = useState<'checking' | 'online' | 'offline'>('checking');
  const [lastSeen, setLastSeen] = useState<number>();
  const [samples, setSamples] = useState<Sample[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [syncConfig, setSyncConfig] = useState<SyncIntervalStatus>();
  const [selectedIntervalSec, setSelectedIntervalSec] = useState<number>(300);
  const ready = Boolean(overview);

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 280);
    return () => clearTimeout(timer);
  }, [query]);

  const overviewQueryString = useMemo(() => {
    const params = new URLSearchParams();
    if (biFrom || biTo) {
      if (biFrom) params.set('from', biFrom);
      if (biTo) params.set('to', biTo);
    } else if (period !== '7') {
      params.set('days', period);
    }
    if (biTopic) params.set('topic', biTopic);
    if (biHour !== null) params.set('hour', String(biHour));
    const qs = params.toString();
    return qs ? '?' + qs : '';
  }, [period, biFrom, biTo, biTopic, biHour]);

  const refreshOverview = useCallback(async () => {
    const summary = await api<Overview>('/api/admin/overview' + overviewQueryString);
    setBase(summary.device);
    setOverview(summary);
  }, [overviewQueryString]);

  const buildConversationParams = useCallback(
    (overridePageSize?: number) => {
      const params = new URLSearchParams({
        paginated: '1',
        page: String(overridePageSize ? 1 : page),
        pageSize: String(overridePageSize ?? pageSize),
        sort: convSort,
      });
      if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
      if (convTopic) params.set('topic', convTopic);
      if (convSource) params.set('source', convSource);
      if (convFrom) params.set('from', convFrom);
      if (convTo) params.set('to', convTo);
      if (convHour !== '') params.set('hour', convHour);
      if (convDepth) params.set('depth', convDepth);
      return params;
    },
    [page, convSort, debouncedQuery, convTopic, convSource, convFrom, convTo, convHour, convDepth]
  );

  const refreshConversations = useCallback(async () => {
    if (overview?.conversationStatsAvailable === false) {
      setConvData(undefined);
      return;
    }
    setConvLoading(true);
    try {
      const data = await api<PaginatedConversations>(
        conversationsEndpoint + '?' + buildConversationParams().toString()
      );
      setConvData(data);
    } finally {
      setConvLoading(false);
    }
  }, [overview?.conversationStatsAvailable, buildConversationParams]);

  const refreshChanges = useCallback(async () => {
    if (!receivedOnly || overview?.conversationStatsAvailable === false) {
      setChangesData(undefined);
      return;
    }
    setChangesLoading(true);
    try {
      const params = new URLSearchParams({
        view: 'changes',
        page: String(changesPage),
        pageSize: String(pageSize),
      });
      if (changeKind) params.set('kind', changeKind);
      if (changeSource) params.set('source', changeSource);
      if (changeFrom) params.set('from', changeFrom);
      if (changeTo) params.set('to', changeTo);
      const data = await api<PaginatedChanges>('/api/admin/conversation-sync?' + params.toString());
      setChangesData(data);
    } finally {
      setChangesLoading(false);
    }
  }, [overview?.conversationStatsAvailable, changesPage, changeKind, changeSource, changeFrom, changeTo]);

  const refreshSyncConfig = useCallback(async () => {
    const res = await api<{ syncConfig: SyncIntervalStatus }>('/api/admin?syncConfig=1');
    setSyncConfig(res.syncConfig);
    const activeSec = res.syncConfig.desiredSec ?? res.syncConfig.appliedSec;
    if (activeSec && syncIntervalOptions.some(opt => opt.value === activeSec)) {
      setSelectedIntervalSec(activeSec);
    }
  }, []);

  const refresh = useCallback(async () => {
    await refreshOverview();
  }, [refreshOverview]);

  useEffect(() => {
    void refreshOverview()
      .catch(e => setError(messageOf(e)))
      .finally(() => setLoading(false));
  }, [refreshOverview]);

  useEffect(() => {
    if (tab !== 'history' || !ready || overview?.conversationStatsAvailable === false) return;
    if (receivedOnly && historyView === 'changes') {
      void refreshChanges().catch(e => setError(messageOf(e)));
    } else {
      void refreshConversations().catch(e => setError(messageOf(e)));
    }
  }, [tab, ready, historyView, overview?.conversationStatsAvailable, refreshConversations, refreshChanges, revision]);

  useEffect(() => {
    if (tab !== 'device' || !ready) return;
    void refreshSyncConfig().catch(() => {});
  }, [tab, ready, revision, refreshSyncConfig]);

  useEffect(() => {
    if (tab !== 'device' || syncConfig?.status !== 'pending') return;
    const timer = setInterval(() => {
      void refreshSyncConfig().catch(() => {});
    }, 10000);
    return () => clearInterval(timer);
  }, [tab, syncConfig?.status, refreshSyncConfig]);

  // Sync non-modal slide-over drawer open/close with detail state
  useEffect(() => {
    const el = drawer.current;
    if (!el) return;
    if (detail && !el.open) {
      el.show();
    } else if (!detail && el.open) {
      el.close();
    }
  }, [detail]);

  useEffect(() => {
    if (!detail) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && canLeaveEditor()) {
        setDetail(undefined);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  useEffect(() => {
    if (!base || !monitoring || !ready) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let request: AbortController | undefined;
    async function readDevice() {
      request = new AbortController();
      try {
        const endpoint =
          process.env.NEXT_PUBLIC_ADMIN_ONLY === '1' ? '/api/admin/overview?live' : base + '/api/state';
        const response = await fetch(endpoint, {
          cache: 'no-store',
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(3500)]),
        });
        if (!response.ok) throw new Error();
        const state: Device = await response.json();
        if (typeof state.running !== 'boolean' || !Number.isFinite(state.capture_fps)) throw new Error();
        if (!active) return;
        const time = Date.now();
        setDevice(state);
        setConnection('online');
        setLastSeen(time);
        if (state.running || state.draining) {
          setSamples(previous => [
            ...previous.slice(-19),
            {
              time,
              camera: state.capture_fps,
              pose: Number.isFinite(state.pose_fps) ? state.pose_fps : undefined,
            },
          ]);
        }
      } catch {
        if (active) {
          setDevice(undefined);
          setConnection('offline');
        }
      } finally {
        if (active) timer = setTimeout(readDevice, 3000);
      }
    }
    void readDevice();
    return () => {
      active = false;
      request?.abort();
      clearTimeout(timer);
    };
  }, [base, monitoring, ready, revision]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      const msg = messageOf(e);
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function open(id: string) {
    const suffix = receivedOnly ? '?id=' : '/';
    const next = await api<Detail>(conversationsEndpoint + suffix + encodeURIComponent(id));
    setDetail(next);
    setTitle(next.conversation.title);
  }

  function canLeaveEditor() {
    const changed = !receivedOnly && detail && title !== detail.conversation.title;
    return !changed || window.confirm('Bỏ nội dung chưa lưu?');
  }

  function drillDownToConversations(filters: {
    q?: string;
    topic?: TopicId | '';
    source?: MessageSource | '';
    from?: string;
    to?: string;
    hour?: string;
    depth?: string;
  }) {
    if (filters.q !== undefined) {
      setQuery(filters.q);
      setDebouncedQuery(filters.q);
    }
    if (filters.topic !== undefined) setConvTopic(filters.topic);
    if (filters.source !== undefined) setConvSource(filters.source);
    if (filters.from !== undefined) setConvFrom(filters.from);
    if (filters.to !== undefined) setConvTo(filters.to);
    if (filters.hour !== undefined) setConvHour(filters.hour);
    if (filters.depth !== undefined) setConvDepth(filters.depth);
    setPage(1);
    location.hash = 'history';
  }

  function clearHistoryFilters() {
    setQuery('');
    setDebouncedQuery('');
    setConvTopic('');
    setConvSource('');
    setConvFrom('');
    setConvTo('');
    setConvHour('');
    setConvDepth('');
    setConvSort('updated_desc');
    setPage(1);
  }

  async function exportCsv() {
    const all = await api<PaginatedConversations>(
      conversationsEndpoint + '?' + buildConversationParams(1000).toString()
    );
    const quote = (value: string) =>
      '"' + (/^\s*[=+\-@\t\r]/u.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
    const lines = all.items.map(row =>
      [row.title, row.topicLabel, timestamp(row.createdAt), timestamp(row.updatedAt), String(row.messageCount)]
        .map(quote)
        .join(',')
    );
    const blob = new Blob(['\uFEFF' + ['Tên hội thoại,Chủ đề,Ngày tạo,Cập nhật,Số tin nhắn', ...lines].join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pbl6-hoi-thoai.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(`Đã xuất ${all.items.length} hội thoại ra CSV.`);
  }

  const stats = overview?.conversationStatsAvailable === false ? undefined : overview;
  const bi = stats?.bi;
  const numericPeriod = period === '7' || period === '14' || period === '30' ? Number(period) : 30;
  const fallbackDays = stats?.days.slice(-numericPeriod) ?? [];
  const days = bi?.dailyTrend ?? fallbackDays.map(d => ({ ...d, conversations: 0, other: d.messages - d.sign }));
  const peakFps = Math.max(1, ...samples.map(sample => Math.max(sample.camera, sample.pose ?? 0)));
  const piState = !monitoring
    ? 'unknown'
    : connection === 'online'
      ? device?.last_error
        ? 'error'
        : 'online'
      : connection;
  const health = !monitoring
    ? 'Đã tạm dừng'
    : connection === 'online'
      ? device?.last_error
        ? 'Báo lỗi'
        : 'Đã kết nối'
      : connection === 'offline'
        ? 'Mất kết nối'
        : 'Đang kiểm tra';
  const liveDevice = monitoring ? device : undefined;
  const isStale = Boolean(lastSeen && (connection !== 'online' || nowTick - lastSeen > 10000));

  const vision = monitoring && connection === 'online' ? device?.vision_status : undefined;
  const incident = !monitoring
    ? undefined
    : connection === 'offline'
      ? {
          title: 'Mất kết nối với Raspberry Pi',
          next: 'Kiểm tra nguồn, dịch vụ và kết nối mạng từ Homelab đến Raspberry Pi.',
        }
      : vision === 'offline'
        ? {
            title: 'Mất kết nối với Vision',
            next: 'Kiểm tra Vision và kết nối mạng giữa Vision với Raspberry Pi.',
          }
        : device?.last_error
          ? {
              title: 'Raspberry Pi báo lỗi',
              next: 'Mở mục Thiết bị để xem lỗi gần nhất của Raspberry Pi.',
            }
          : undefined;
  const warning = Boolean(incident);

  function openGmail() {
    setProfile(false);
    dialog.current?.showModal();
  }

  const hasHistoryFilters = Boolean(
    debouncedQuery || convTopic || convSource || convFrom || convTo || convHour !== '' || convDepth
  );
  const hasChangeFilters = Boolean(changeKind || changeSource || changeFrom || changeTo);
  const activeSyncStatus = historyView === 'changes' ? changesData?.syncStatus : convData?.syncStatus;

  return (
    <div className={s.shell}>
      <aside className={s.sidebar}>
        <div className={s.brand}>
          <b>P6</b>
          <div>
            PBL6 <small>Web Admin</small>
          </div>
        </div>
        <nav aria-label="Quản trị">
          {available.map(key => (
            <button
              key={key}
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => {
                location.hash = key;
                setProfile(false);
              }}
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <path d={icons[key]} />
              </svg>
              {tabs[key]}
            </button>
          ))}
        </nav>
        <select
          className={s.mobileNav}
          aria-label="Chuyển trang"
          value={tab}
          onChange={e => (location.hash = e.target.value)}
        >
          {available.map(key => (
            <option key={key} value={key}>
              {tabs[key]}
            </option>
          ))}
        </select>
        <div className={s.profile} ref={personal}>
          <button
            className={s.avatar}
            aria-label="Menu cá nhân"
            aria-expanded={profile}
            onClick={() => setProfile(!profile)}
          >
            <b>{user.name[0].toUpperCase()}</b>
            <span>{user.name}</span>⌄
          </button>
          {profile && (
            <div className={s.pop}>
              <button className={s.button} onClick={openGmail}>
                {linked ? 'Đổi Gmail' : 'Liên kết Gmail'}
              </button>
              <button
                className={s.button}
                onClick={() =>
                  void run(async () => {
                    await action({ action: 'logout' });
                    window.location.replace(location.pathname);
                  })
                }
              >
                Đăng xuất
              </button>
              {process.env.NEXT_PUBLIC_ADMIN_ONLY !== '1' && <Link href="/">Mở Sign to Speech</Link>}
            </div>
          )}
        </div>
      </aside>
      <Gmail
        dialog={dialog}
        linked={!!linked}
        updated={() => {
          setLinked(true);
          setRevision(n => n + 1);
          notify('Đã cập nhật Gmail khôi phục.');
        }}
      />

      <main className={s.main}>
        <header className={s.header}>
          <div>
            <h1>{tabs[tab]}</h1>
            {tab === 'overview' ? (
              <div className={s.liveClock} data-testid="admin-live-clock" aria-label="Giờ Việt Nam hiện tại">
                <span className={s.clockDot} aria-hidden="true" />
                <span className={s.clockTime}>{vnClock ? vnClock.time : '--:--:--'}</span>
                <span className={s.clockSep} aria-hidden="true">·</span>
                <span className={s.clockDate}>{vnClock ? vnClock.date : 'Việt Nam'}</span>
                <span className={s.clockTz}>ICT · UTC+7</span>
              </div>
            ) : (
              <p>
                {
                  {
                    overview: '',
                    history: 'Tìm kiếm, phân loại chủ đề, lọc chéo và xuất danh sách hội thoại',
                    device: 'Số đo trực tiếp từ Raspberry Pi',
                    events: 'Các lần mất kết nối và lỗi nhận dạng',
                    accounts: 'Quản lý tài khoản quản trị và lời mời',
                    audit: 'Các thay đổi về tài khoản và vận hành',
                  }[tab]
                }
              </p>
            )}
          </div>
          <div className={s.toolbar}>
            <button
              className={s.bell}
              data-warning={!!warning}
              aria-label={warning ? 'Cảnh báo thiết bị đang mở' : 'Xem cảnh báo thiết bị'}
              title={warning ? 'Thiết bị có cảnh báo' : 'Xem lịch sử và cảnh báo'}
              onClick={() => (location.hash = 'events')}
            >
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M5 10a7 7 0 0 1 14 0v4l2 4H3l2-4zM10 21h4" />
              </svg>
            </button>
            <button
              className={s.button}
              aria-label="Làm mới"
              disabled={busy || loading}
              onClick={() =>
                void run(async () => {
                  await refresh();
                  setRevision(n => n + 1);
                  setNotice('Đã cập nhật dữ liệu đã lưu.');
                  notify('Đã cập nhật dữ liệu mới nhất.');
                })
              }
            >
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M20 9a8.5 8.5 0 1 0 0 6 M20 3v6h-6" />
              </svg>
              <span>Làm mới</span>
            </button>
          </div>
        </header>

        {loading && (
          <div className={s.skeletonGrid} role="status" aria-label="Đang tải dữ liệu…">
            <div className={s.opsGrid}>
              <div className={`${s.skeleton} ${s.skeletonCard}`} />
              <div className={`${s.skeleton} ${s.skeletonCard}`} />
            </div>
            <div className={s.kpiBento}>
              <div className={`${s.skeleton} ${s.skeletonCard}`} />
              <div className={`${s.skeleton} ${s.skeletonCard}`} />
              <div className={`${s.skeleton} ${s.skeletonCard}`} />
              <div className={`${s.skeleton} ${s.skeletonCard}`} />
            </div>
            <div className={`${s.skeleton} ${s.skeletonChart}`} />
            <span className={s.visuallyHidden}>Đang tải dữ liệu…</span>
          </div>
        )}
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className={s.notice} role="status">
            {notice}
          </p>
        )}
        {incident && tab === 'device' && (
          <div role="alert" className={s.error}>
            {incident.title}{' '}
            <button className={s.button} onClick={() => (location.hash = 'events')}>
              Xem lịch sử & cảnh báo
            </button>
          </div>
        )}

        {tab === 'overview' && (
          <div className={s.opsGrid}>
            <section className={s.panel} aria-labelledby="device-summary">
              <h2 id="device-summary">Trạng thái thiết bị</h2>
              <dl className={s.healthList}>
                <div>
                  <dt>Raspberry Pi</dt>
                  <dd data-state={piState}>
                    <span>{health}</span>
                    {lastSeen && <small>Phản hồi gần nhất · {timestamp(lastSeen)}</small>}
                  </dd>
                </div>
                <div>
                  <dt>Vision</dt>
                  <dd data-state={vision ?? 'unknown'}>
                    {vision === 'online' ? 'Đã kết nối' : vision === 'offline' ? 'Mất kết nối' : 'Chưa xác định'}
                  </dd>
                </div>
              </dl>
            </section>
            <section className={s.panel} data-incident={Boolean(incident)} aria-labelledby="incident-summary">
              <h2 id="incident-summary">Việc cần xử lý</h2>
              {incident ? (
                <>
                  <div role="alert" className={s.incidentSummary}>
                    <strong>{incident.title}</strong>
                    <p>{incident.next}</p>
                  </div>
                  <div className={s.toolbar}>
                    {connection === 'online' && (
                      <a href="#device" className={s.button}>
                        Xem thiết bị
                      </a>
                    )}
                    <a href="#events" className={s.textButton}>
                      Xem lịch sử & cảnh báo
                    </a>
                  </div>
                </>
              ) : (
                <p className={s.muted}>
                  {!monitoring
                    ? 'Đã tạm dừng theo dõi trực tiếp.'
                    : connection === 'checking'
                      ? 'Đang kiểm tra kết nối.'
                      : vision === 'online'
                        ? 'Chưa phát hiện cảnh báo.'
                        : 'Chưa có dữ liệu về kết nối Vision.'}
                </p>
              )}
            </section>
          </div>
        )}

        {(tab === 'events' || tab === 'accounts' || tab === 'audit') && (
          <Operations
            key={tab}
            revision={revision}
            openGmail={openGmail}
            device={base}
            tab={tab}
            user={user}
            onNotify={notify}
          />
        )}

        {overview?.conversationStatsAvailable === false && (tab === 'overview' || tab === 'history') && (
          <section className={s.panel} aria-labelledby="conversation-data-status">
            <h2 id="conversation-data-status">{tab === 'overview' ? 'Thống kê hội thoại' : 'Hội thoại từ Raspberry Pi'}</h2>
            <p className={s.muted} role="status">
              Đang chờ Raspberry Pi đồng bộ dữ liệu hội thoại.
            </p>
          </section>
        )}

        {stats && tab === 'overview' && (
          <>
            <div className={s.biToolbar}>
              <div className={s.biControls}>
                <label>
                  Khoảng thời gian{' '}
                  <select
                    aria-label="Khoảng thời gian"
                    value={biFrom || biTo ? 'custom' : period}
                    onChange={event => {
                      const val = event.target.value;
                      if (val === 'custom') return;
                      setBiFrom('');
                      setBiTo('');
                      setPeriod(val);
                    }}
                  >
                    <option value="7">7 ngày</option>
                    <option value="14">14 ngày</option>
                    <option value="30">30 ngày</option>
                    <option value="all">Tất cả</option>
                    {(biFrom || biTo) && <option value="custom">Tùy chọn</option>}
                  </select>
                </label>
                <label>
                  Từ{' '}
                  <input
                    type="date"
                    aria-label="Từ ngày"
                    value={biFrom}
                    onChange={e => setBiFrom(e.target.value)}
                  />
                </label>
                <label>
                  Đến{' '}
                  <input
                    type="date"
                    aria-label="Đến ngày"
                    value={biTo}
                    onChange={e => setBiTo(e.target.value)}
                  />
                </label>
                {(biFrom || biTo) && (
                  <button
                    type="button"
                    className={s.button}
                    onClick={() => {
                      setBiFrom('');
                      setBiTo('');
                    }}
                  >
                    Xóa ngày
                  </button>
                )}
              </div>
              <div className={s.biMeta}>
                {bi?.range.activeTopic && (
                  <span className={s.chip}>
                    Chủ đề: {topicOptions.find(t => t.value === bi.range.activeTopic)?.label}
                    <button type="button" aria-label="Bỏ lọc chủ đề" onClick={() => setBiTopic(null)}>
                      ×
                    </button>
                  </span>
                )}
                {bi?.range.activeHour !== null && bi?.range.activeHour !== undefined && (
                  <span className={s.chip}>
                    Giờ: {String(bi.range.activeHour).padStart(2, '0')}h
                    <button type="button" aria-label="Bỏ lọc giờ" onClick={() => setBiHour(null)}>
                      ×
                    </button>
                  </span>
                )}
                {bi && <span>Cập nhật: {timestamp(bi.generatedAt)} · Giờ Việt Nam</span>}
              </div>
            </div>

            <section aria-labelledby="stats-summary">
              <h2 className={s.statsHeading} id="stats-summary">
                Thống kê tin nhắn và hội thoại
              </h2>
              <div className={s.kpiBento}>
                {(() => {
                  const k = bi?.kpis.conversations;
                  const delta = formatDelta(k?.deltaPct ?? null);
                  return (
                    <article className={s.kpiCard}>
                      <div className={s.kpiTop}>
                        <span>Hội thoại</span>
                        <span className={s.deltaBadge} data-trend={delta.trend}>
                          {delta.text}
                        </span>
                      </div>
                      <div className={s.kpiValueRow}>
                        <strong>{count(k?.value ?? stats.conversations)}</strong>
                        <small className={s.muted}>{bi?.range.label ?? 'Trong kỳ'}</small>
                      </div>
                      <SparklineChart values={k?.sparkline ?? []} label="Xu hướng hội thoại" />
                    </article>
                  );
                })()}
                {(() => {
                  const k = bi?.kpis.messages;
                  const delta = formatDelta(k?.deltaPct ?? null);
                  return (
                    <article className={s.kpiCard}>
                      <div className={s.kpiTop}>
                        <span>Tổng tin nhắn</span>
                        <span className={s.deltaBadge} data-trend={delta.trend}>
                          {delta.text}
                        </span>
                      </div>
                      <div className={s.kpiValueRow}>
                        <strong>{count(k?.value ?? stats.messages)}</strong>
                        <small className={s.muted}>Mọi nguồn tin nhắn</small>
                      </div>
                      <SparklineChart values={k?.sparkline ?? []} color="#7ab8f5" label="Xu hướng tin nhắn" />
                    </article>
                  );
                })()}
                {(() => {
                  const k = bi?.kpis.avgDepth;
                  const diff = k?.delta ?? 0;
                  const trend = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
                  return (
                    <article className={s.kpiCard}>
                      <div className={s.kpiTop}>
                        <span>Độ sâu TB</span>
                        <span className={s.deltaBadge} data-trend={trend}>
                          {diff > 0 ? `+${diff}` : diff} tin nhắn / hội thoại
                        </span>
                      </div>
                      <div className={s.kpiValueRow}>
                        <strong>{k ? k.value.toLocaleString('vi-VN') : '0'}</strong>
                        <small className={s.muted}>Tin nhắn / hội thoại</small>
                      </div>
                      <SparklineChart values={k?.sparkline ?? []} color="#b8a1f7" label="Xu hướng độ sâu" />
                    </article>
                  );
                })()}
                {(() => {
                  const k = bi?.kpis.signMessages;
                  const delta = formatDelta(k?.deltaPct ?? null);
                  return (
                    <article className={s.kpiCard}>
                      <div className={s.kpiTop}>
                        <span>Tin nhắn từ ký hiệu</span>
                        <span className={s.deltaBadge} data-trend={delta.trend}>
                          {delta.text}
                        </span>
                      </div>
                      <div className={s.kpiValueRow}>
                        <strong>{count(k?.value ?? stats.sources.sign)}</strong>
                        <small className={s.muted}>{k ? `${k.sharePct}% tổng tin nhắn` : 'Đã lưu'}</small>
                      </div>
                      <SparklineChart values={k?.sparkline ?? []} color="#f1cf96" label="Xu hướng tin nhắn từ ký hiệu" />
                    </article>
                  );
                })()}
              </div>
            </section>

            <div className={s.bentoPrimary}>
              <section className={s.panel}>
                <div className={s.sectionHead}>
                  <h2>Tin nhắn theo ngày</h2>
                  <span className={s.muted}>Nhấp vào cột để xem hội thoại trong ngày</span>
                </div>
                <div className={s.legend}>
                  <span>
                    <i /> Tin nhắn từ ký hiệu
                  </span>
                  <span>
                    <i /> Nguồn tin nhắn khác
                  </span>
                  <span>
                    <i /> Hội thoại
                  </span>
                </div>
                <div role="img" aria-label="Biểu đồ tin nhắn đã lưu theo ngày">
                  <DailyTrendChart
                    days={days}
                    onSelectDate={date => drillDownToConversations({ from: date, to: date })}
                  />
                  <div className={s.visuallyHidden} aria-hidden="true">
                    {days.map(day => (
                      <span
                        key={day.date}
                        title={day.date + ' · ' + day.messages + ' tin nhắn, ' + day.sign + ' từ ký hiệu'}
                      />
                    ))}
                  </div>
                </div>
                <p className={s.muted}>
                  {count(days.reduce((sum, day) => sum + day.messages, 0))} tin nhắn trong{' '}
                  {bi?.range.label.toLowerCase() ?? `${days.length} ngày`} · Giờ Việt Nam
                </p>
                <details>
                  <summary>Xem số liệu theo ngày</summary>
                  <ul className={s.dayList}>
                    {days.map(day => (
                      <li key={day.date}>
                        {day.date} · {day.messages} tin nhắn · {day.sign} từ ký hiệu
                      </li>
                    ))}
                  </ul>
                </details>
              </section>

              <section className={s.panel}>
                <div className={s.sectionHead}>
                  <h2>Chủ đề giao tiếp</h2>
                  <span className={s.muted}>Nhấp để lọc chéo</span>
                </div>
                {bi && (
                  <div className={s.topicLayout}>
                    <TopicDonutChart
                      topics={bi.topics}
                      activeTopic={biTopic}
                      onSelectTopic={topicId => setBiTopic(prev => (prev === topicId ? null : (topicId as TopicId)))}
                    />
                    <div className={s.topicList}>
                      {bi.topics.map(item => (
                        <button
                          key={item.id}
                          type="button"
                          className={s.topicRow}
                          aria-pressed={biTopic === item.id}
                          onClick={() => setBiTopic(prev => (prev === item.id ? null : item.id))}
                        >
                          <span className={s.topicName}>
                            <i className={s.topicDot} style={{ backgroundColor: item.color }} />
                            <span>{item.label}</span>
                          </span>
                          <span className={s.topicMeta}>
                            {count(item.conversations)} · {item.sharePct}%
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {biTopic && (
                  <button
                    type="button"
                    className={s.button}
                    onClick={() => drillDownToConversations({ topic: biTopic })}
                  >
                    Mở danh sách hội thoại chủ đề này
                  </button>
                )}
              </section>
            </div>

            <div className={s.bentoSecondary}>
              <section className={s.panel}>
                <div className={s.sectionHead}>
                  <h2>Nhịp hoạt động 24 giờ</h2>
                  {bi?.peakHour && (
                    <span className={s.badge}>
                      Cao điểm: {String(bi.peakHour.hour).padStart(2, '0')}h ({count(bi.peakHour.messages)} tin nhắn)
                    </span>
                  )}
                </div>
                {bi && (
                  <HourlyHeatmap
                    hours={bi.hourlyHeatmap}
                    activeHour={biHour}
                    onSelectHour={h => setBiHour(prev => (prev === h ? null : h))}
                  />
                )}
              </section>

              <section className={s.panel}>
                <div className={s.sectionHead}>
                  <h2>Độ sâu hội thoại</h2>
                  <span className={s.muted}>Nhấp thanh để lọc</span>
                </div>
                {bi && (
                  <DepthBarChart
                    distribution={bi.depthDistribution}
                    onSelectDepth={bucket => drillDownToConversations({ depth: bucket })}
                  />
                )}
              </section>

              <section className={s.panel}>
                <h2>Nguồn tin nhắn</h2>
                {Object.entries(sources).map(([key, label]) => {
                  const value = (bi?.sources ?? stats.sources)[key as MessageSource] ?? 0;
                  const maxVal = Math.max(1, bi?.kpis.messages.value ?? stats.messages);
                  return (
                    <div key={key} className={s.source}>
                      <div>
                        <span>{label}</span>
                        <b>{count(value)}</b>
                      </div>
                      <progress aria-label={label} value={value} max={maxVal} />
                    </div>
                  );
                })}
                <p className={s.muted}>Một tin nhắn có thể có nhiều nguồn.</p>
              </section>
            </div>

            <div className={s.bentoInsights}>
              <section className={s.panel}>
                <div className={s.sectionHead}>
                  <h2>Từ khóa & ý định nổi bật</h2>
                  <span className={s.muted}>Đã lọc từ dừng tiếng Việt</span>
                </div>
                {bi?.topKeywords.length ? (
                  <div className={s.keywordCloud}>
                    {bi.topKeywords.map(kw => (
                      <button
                        key={kw.term}
                        type="button"
                        className={s.keywordPill}
                        title={`${kw.count} lượt nhắc trong ${kw.conversations} hội thoại`}
                        onClick={() => drillDownToConversations({ q: kw.term })}
                      >
                        <span>{kw.term}</span>
                        <small>{kw.count}</small>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className={s.muted}>Chưa đủ từ khóa nổi bật trong khoảng thời gian đã chọn.</p>
                )}
              </section>

              <section className={s.panel}>
                <div className={s.sectionHead}>
                  <h2>Nhận định tự động</h2>
                  <span className={s.muted}>Tính từ dữ liệu SQLite thực</span>
                </div>
                <div className={s.insightList}>
                  {(bi?.insights ?? []).map(item => (
                    <article key={item.id} className={s.insightCard} data-tone={item.tone}>
                      <strong>{item.title}</strong>
                      <p>{item.detail}</p>
                      {item.action && (
                        <div>
                          <button
                            type="button"
                            className={s.textButton}
                            onClick={() =>
                              drillDownToConversations({
                                topic: (item.action!.filter.topic as TopicId | undefined) ?? '',
                                hour: item.action!.filter.hour ?? '',
                              })
                            }
                          >
                            {item.action.label} →
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}

        {stats && tab === 'history' && (
          <section className={s.panel}>
            {receivedOnly && (
              <div className={s.sectionHead}>
                <div className={s.viewToggle} role="group" aria-label="Chế độ xem hội thoại">
                  <button
                    type="button"
                    className={s.viewTab}
                    aria-pressed={historyView === 'list'}
                    onClick={() => setHistoryView('list')}
                  >
                    Danh sách
                  </button>
                  <button
                    type="button"
                    className={s.viewTab}
                    aria-pressed={historyView === 'changes'}
                    onClick={() => setHistoryView('changes')}
                  >
                    Thay đổi
                  </button>
                </div>
                {activeSyncStatus && (
                  <span className={s.muted}>
                    {activeSyncStatus.lastReceivedAt
                      ? `Đồng bộ gần nhất · ${timestamp(activeSyncStatus.lastReceivedAt)} · ${count(activeSyncStatus.totalReceipts)} biên nhận`
                      : 'Chưa có biên nhận đồng bộ'}
                  </span>
                )}
              </div>
            )}

            {historyView === 'changes' && receivedOnly ? (
              <>
                <div className={s.filterGrid}>
                  <select
                    aria-label="Lọc thao tác"
                    value={changeKind}
                    onChange={e => {
                      setChangeKind(e.target.value as '' | SyncChangeKind);
                      setChangesPage(1);
                    }}
                  >
                    <option value="">Tất cả thao tác</option>
                    {Object.entries(changeKinds).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Lọc nguồn tin nhắn"
                    value={changeSource}
                    onChange={e => {
                      setChangeSource(e.target.value as '' | MessageSource);
                      setChangesPage(1);
                    }}
                  >
                    <option value="">Tất cả nguồn tin nhắn</option>
                    {Object.entries(sources).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    aria-label="Thay đổi từ ngày"
                    value={changeFrom}
                    onChange={e => {
                      setChangeFrom(e.target.value);
                      setChangesPage(1);
                    }}
                  />
                  <input
                    type="date"
                    aria-label="Thay đổi đến ngày"
                    value={changeTo}
                    onChange={e => {
                      setChangeTo(e.target.value);
                      setChangesPage(1);
                    }}
                  />
                  {hasChangeFilters && (
                    <button
                      type="button"
                      className={s.button}
                      onClick={() => {
                        setChangeKind('');
                        setChangeSource('');
                        setChangeFrom('');
                        setChangeTo('');
                        setChangesPage(1);
                      }}
                    >
                      Xóa bộ lọc
                    </button>
                  )}
                </div>

                {changesLoading && !changesData && (
                  <div className={s.skeletonGrid} role="status" aria-label="Đang tải lịch sử thay đổi…">
                    <div className={`${s.skeleton} ${s.skeletonRow}`} />
                    <div className={`${s.skeleton} ${s.skeletonRow}`} />
                    <div className={`${s.skeleton} ${s.skeletonRow}`} />
                  </div>
                )}

                <div className={s.tableScroll} tabIndex={0} role="region" aria-label="Thay đổi hội thoại từ Raspberry Pi">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Giờ</th>
                        <th scope="col">Thao tác</th>
                        <th scope="col">Hội thoại</th>
                        <th scope="col">Nguồn tin nhắn</th>
                        <th scope="col">Chi tiết</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(changesData?.items ?? []).map(row => (
                        <tr key={row.id}>
                          <td>{timestamp(row.time)}</td>
                          <td>
                            <span className={s.badge}>{changeKinds[row.kind]}</span>
                          </td>
                          <td>
                            {row.deleted ? (
                              <span className={s.muted}>Hội thoại đã xóa</span>
                            ) : (
                              row.title || 'Hội thoại'
                            )}
                          </td>
                          <td>
                            {row.kind === 'rename' || row.kind === 'delete' || !row.sources.length
                              ? '—'
                              : row.sources.map(src => sources[src]).join(' · ')}
                          </td>
                          <td>
                            {row.conversationId ? (
                              <button
                                type="button"
                                className={s.textButton}
                                disabled={busy}
                                onClick={() => {
                                  if (!canLeaveEditor()) return;
                                  void run(() => open(row.conversationId!));
                                }}
                              >
                                Mở hội thoại
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {!changesLoading && !(changesData?.items.length ?? 0) && (
                  <p className={s.muted}>
                    {hasChangeFilters ? 'Không tìm thấy thay đổi phù hợp.' : 'Chưa có thay đổi nào được đồng bộ.'}
                  </p>
                )}

                <div className={s.pagination}>
                  <span>
                    {count(changesData?.total ?? 0)} thay đổi · Trang {changesData?.page ?? 1}/
                    {changesData?.totalPages ?? 1}
                  </span>
                  <button
                    className={s.button}
                    disabled={(changesData?.page ?? 1) <= 1}
                    onClick={() => setChangesPage(p => Math.max(1, p - 1))}
                  >
                    Trước
                  </button>
                  <button
                    className={s.button}
                    disabled={(changesData?.page ?? 1) >= (changesData?.totalPages ?? 1)}
                    onClick={() => setChangesPage(p => p + 1)}
                  >
                    Sau
                  </button>
                </div>
              </>
            ) : (
              <>
            <div className={s.filterGrid}>
              <input
                type="search"
                aria-label="Tìm tên hội thoại"
                placeholder="Tìm tiêu đề hoặc nội dung hội thoại…"
                value={query}
                onChange={event => setQuery(event.target.value)}
              />
              <select
                aria-label="Lọc chủ đề"
                value={convTopic}
                onChange={e => {
                  setConvTopic(e.target.value as '' | TopicId);
                  setPage(1);
                }}
              >
                {topicOptions.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Lọc nguồn tin nhắn"
                value={convSource}
                onChange={e => {
                  setConvSource(e.target.value as '' | MessageSource);
                  setPage(1);
                }}
              >
                <option value="">Tất cả nguồn tin nhắn</option>
                {Object.entries(sources).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="date"
                aria-label="Lọc từ ngày"
                value={convFrom}
                onChange={e => {
                  setConvFrom(e.target.value);
                  setPage(1);
                }}
              />
              <input
                type="date"
                aria-label="Lọc đến ngày"
                value={convTo}
                onChange={e => {
                  setConvTo(e.target.value);
                  setPage(1);
                }}
              />
              <select
                aria-label="Sắp xếp hội thoại"
                value={convSort}
                onChange={e => {
                  setConvSort(e.target.value);
                  setPage(1);
                }}
              >
                <option value="updated_desc">Mới cập nhật</option>
                <option value="updated_asc">Cũ nhất</option>
                <option value="messages_desc">Nhiều tin nhắn nhất</option>
                <option value="messages_asc">Ít tin nhắn nhất</option>
                <option value="title_asc">Tên A–Z</option>
              </select>
              {hasHistoryFilters && (
                <button type="button" className={s.button} onClick={clearHistoryFilters}>
                  Xóa bộ lọc
                </button>
              )}
              <button className={s.button} disabled={!convData?.total} onClick={() => void exportCsv()}>
                Xuất CSV
              </button>
            </div>

            {convLoading && !convData && (
              <div className={s.skeletonGrid} role="status" aria-label="Đang tải danh sách hội thoại…">
                <div className={`${s.skeleton} ${s.skeletonRow}`} />
                <div className={`${s.skeleton} ${s.skeletonRow}`} />
                <div className={`${s.skeleton} ${s.skeletonRow}`} />
              </div>
            )}

            <div className={s.tableScroll} tabIndex={0} role="region" aria-label="Danh sách hội thoại">
              <table>
                <thead>
                  <tr>
                    <th
                      scope="col"
                      aria-sort={convSort === 'title_asc' ? 'ascending' : undefined}
                    >
                      <button
                        type="button"
                        className={s.sortBtn}
                        onClick={() => {
                          setConvSort('title_asc');
                          setPage(1);
                        }}
                      >
                        Hội thoại
                      </button>
                    </th>
                    <th scope="col">Chủ đề</th>
                    <th
                      scope="col"
                      aria-sort={
                        convSort === 'updated_desc'
                          ? 'descending'
                          : convSort === 'updated_asc'
                            ? 'ascending'
                            : undefined
                      }
                    >
                      <button
                        type="button"
                        className={s.sortBtn}
                        onClick={() => {
                          setConvSort(prev => (prev === 'updated_desc' ? 'updated_asc' : 'updated_desc'));
                          setPage(1);
                        }}
                      >
                        Cập nhật
                      </button>
                    </th>
                    <th
                      scope="col"
                      aria-sort={
                        convSort === 'messages_desc'
                          ? 'descending'
                          : convSort === 'messages_asc'
                            ? 'ascending'
                            : undefined
                      }
                    >
                      <button
                        type="button"
                        className={s.sortBtn}
                        onClick={() => {
                          setConvSort(prev => (prev === 'messages_desc' ? 'messages_asc' : 'messages_desc'));
                          setPage(1);
                        }}
                      >
                        Tin nhắn
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(convData?.items ?? []).map(row => (
                    <tr key={row.id}>
                      <td>
                        <button
                          className={s.textButton}
                          disabled={busy}
                          onClick={() => {
                            if (!canLeaveEditor()) return;
                            void run(() => open(row.id));
                          }}
                        >
                          {row.title}
                        </button>
                        {row.preview && row.preview !== row.title && (
                          <span className={s.rowPreview}>{row.preview}</span>
                        )}
                      </td>
                      <td>
                        <span className={s.badge}>{row.topicLabel}</span>
                      </td>
                      <td>{timestamp(row.updatedAt)}</td>
                      <td>{count(row.messageCount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!convLoading && !(convData?.items.length ?? 0) && (
              <p className={s.muted}>
                {hasHistoryFilters ? 'Không tìm thấy hội thoại phù hợp.' : 'Chưa có hội thoại đã lưu.'}
              </p>
            )}

            <div className={s.pagination}>
              <span>
                {count(convData?.total ?? 0)} hội thoại · Trang {convData?.page ?? 1}/{convData?.totalPages ?? 1}
              </span>
              <button
                className={s.button}
                disabled={(convData?.page ?? 1) <= 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
              >
                Trước
              </button>
              <button
                className={s.button}
                disabled={(convData?.page ?? 1) >= (convData?.totalPages ?? 1)}
                onClick={() => setPage(p => p + 1)}
              >
                Sau
              </button>
            </div>
              </>
            )}

            <dialog
              ref={drawer}
              className={s.drawer}
              aria-labelledby="drawer-title"
              onCancel={event => {
                if (!canLeaveEditor()) {
                  event.preventDefault();
                  return;
                }
                setDetail(undefined);
              }}
            >
              {detail && (
                <>
                  <div className={s.drawerHead}>
                    <div>
                      <h2 id="drawer-title">{detail.conversation.title}</h2>
                      <p className={s.muted}>
                        {detail.conversation.topicLabel ?? 'Hội thoại'} · {count(detail.messages.length)} tin nhắn · Cập nhật{' '}
                        {timestamp(detail.conversation.updatedAt)}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={s.button}
                      disabled={busy}
                      onClick={() => {
                        if (canLeaveEditor()) setDetail(undefined);
                      }}
                    >
                      Đóng
                    </button>
                  </div>
                  <div className={s.drawerBody}>
                    {!receivedOnly && (
                      <form
                        className={s.toolbar}
                        onSubmit={event => {
                          event.preventDefault();
                          void run(async () => {
                            await api(
                              '/api/conversations/' + encodeURIComponent(detail.conversation.id),
                              json('PATCH', { title: title.trim() })
                            );
                            await open(detail.conversation.id);
                            await refreshOverview();
                            await refreshConversations();
                            setNotice('Đã đổi tên hội thoại.');
                            notify('Đã đổi tên hội thoại.');
                          });
                        }}
                      >
                        <input
                          aria-label="Tên hội thoại"
                          required
                          maxLength={80}
                          value={title}
                          onChange={event => setTitle(event.target.value)}
                        />
                        <button className={s.primary} disabled={busy || !title.trim()}>
                          Lưu tên
                        </button>
                      </form>
                    )}
                    <ol className={s.messages}>
                      {detail.messages.map(message => (
                        <li key={message.id}>
                          <p>{message.text}</p>
                          <small>
                            {timestamp(message.createdAt)} · {message.sources.map(source => sources[source]).join(', ')}
                          </small>
                        </li>
                      ))}
                    </ol>
                  </div>
                  <div className={s.drawerFoot}>
                    <span className={s.muted}>Tạo lúc {timestamp(detail.conversation.createdAt)}</span>
                    {!receivedOnly && (
                      <button
                        className={s.danger}
                        disabled={busy}
                        onClick={() => {
                          if (!window.confirm('Xóa hội thoại này và toàn bộ tin nhắn bên trong?')) return;
                          void run(async () => {
                            await api('/api/conversations/' + encodeURIComponent(detail.conversation.id), {
                              method: 'DELETE',
                            });
                            setDetail(undefined);
                            await refreshOverview();
                            await refreshConversations();
                            setNotice('Đã xóa hội thoại.');
                            notify('Đã xóa hội thoại.');
                          });
                        }}
                      >
                        Xóa hội thoại
                      </button>
                    )}
                  </div>
                </>
              )}
            </dialog>
          </section>
        )}

        {overview && tab === 'device' && (
          <>
            <section className={s.panel}>
              <div className={s.sectionHead}>
                <div>
                  <h2>Raspberry Pi</h2>
                  <p className={s.muted}>{base}</p>
                </div>
                <button
                  className={s.button}
                  onClick={() => {
                    if (!monitoring) setConnection('checking');
                    setMonitoring(!monitoring);
                  }}
                >
                  {monitoring ? 'Tạm dừng hiển thị' : 'Tiếp tục hiển thị'}
                </button>
              </div>
              <div className={s.toolbar}>
                <p className={s.status} data-online={piState === 'online'}>
                  {health}
                </p>
                {isStale && <span className={s.staleBadge}>Dữ liệu cũ</span>}
                {vision !== undefined && (
                  <span className={s.badge}>
                    Vision: {vision === 'online' ? 'Đã kết nối' : vision === 'offline' ? 'Mất kết nối' : 'Chưa xác định'}
                  </span>
                )}
              </div>
              <p className={s.muted}>Homelab vẫn ghi lịch sử khi bạn tạm dừng hiển thị hoặc đóng trang.</p>
              {liveDevice && (
                <p>{formatUserFacingState(liveDevice.running, liveDevice.draining, liveDevice.segmenter_state)}</p>
              )}
              {liveDevice?.last_error && (
                <p role="alert" className={s.error}>
                  {liveDevice.last_error}
                </p>
              )}
              {lastSeen && <p className={s.muted}>Phản hồi gần nhất · {timestamp(lastSeen)}</p>}
              <div className={s.metrics}>
                <Metric label="Camera FPS" value={count(liveDevice?.capture_fps)} note="Khung hình thu mỗi giây" />
                <Metric label="FPS xử lý tư thế" value={count(liveDevice?.pose_fps)} note="Khung hình xử lý mỗi giây" />
                <Metric label="Đoạn chờ" value={count(liveDevice?.queue_depth)} note="Chờ xử lý" />
                <Metric
                  label="Lượt ký đã chốt"
                  value={count(liveDevice?.turnCount ?? liveDevice?.utterances?.length)}
                  note="Trong lượt đang chạy"
                />
              </div>
            </section>
            <section className={s.panel}>
              <h2>Tốc độ trong lúc nhận dạng</h2>
              {samples.length ? (
                <>
                  <div className={s.legend}>
                    <span>
                      <i /> Camera FPS
                    </span>
                    <span>
                      <i /> FPS xử lý tư thế
                    </span>
                  </div>
                  <DeviceFpsChart samples={samples} />
                  <p className={s.muted}>
                    {samples.length} lần đo gần nhất trong lần mở trang này · Cao nhất {count(peakFps)} FPS
                  </p>
                  <details>
                    <summary>Xem số liệu từng lần đo</summary>
                    <ul className={s.dayList}>
                      {samples.map(sample => (
                        <li key={sample.time}>
                          {new Date(sample.time).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })} · Camera FPS:{' '}
                          {count(sample.camera)} · FPS xử lý tư thế: {count(sample.pose)}
                        </li>
                      ))}
                    </ul>
                  </details>
                </>
              ) : (
                <p className={s.muted}>Chưa có lần đo FPS. Khi Raspberry Pi bắt đầu nhận dạng ký hiệu, tốc độ sẽ tự động hiển thị tại đây.</p>
              )}
            </section>
            <section className={s.panel}>
              <div className={s.sectionHead}>
                <div>
                  <h2>Chu kỳ đồng bộ hội thoại</h2>
                  <p className={s.muted}>Điều khiển lịch đồng bộ hội thoại từ Raspberry Pi qua ThingsBoard.</p>
                </div>
                {syncConfig && (
                  <span className={s.syncPill} data-status={syncConfig.status}>
                    {syncConfig.status === 'applied'
                      ? 'Đã áp dụng'
                      : syncConfig.status === 'pending'
                        ? 'Chờ Raspberry Pi áp dụng'
                        : syncConfig.status === 'unconfigured'
                          ? 'Chưa cấu hình ThingsBoard'
                          : 'Không kết nối được ThingsBoard'}
                  </span>
                )}
              </div>
              <div className={s.metrics}>
                <Metric
                  label="Chu kỳ đang chạy trên Raspberry Pi"
                  value={
                    syncConfig?.appliedSec
                      ? syncIntervalOptions.find(o => o.value === syncConfig.appliedSec)?.label ?? `${syncConfig.appliedSec}s`
                      : '—'
                  }
                  note={syncConfig?.appliedAt ? `Áp dụng lúc ${timestamp(syncConfig.appliedAt)}` : 'Chưa có phản hồi từ Raspberry Pi'}
                />
                <Metric
                  label="Chu kỳ yêu cầu"
                  value={
                    syncConfig?.desiredSec
                      ? syncIntervalOptions.find(o => o.value === syncConfig.desiredSec)?.label ?? `${syncConfig.desiredSec}s`
                      : '—'
                  }
                  note={syncConfig?.requestedAt ? `Lưu lúc ${timestamp(syncConfig.requestedAt)}` : 'Dùng lịch mặc định'}
                />
              </div>
              <form
                className={s.toolbar}
                onSubmit={event => {
                  event.preventDefault();
                  void run(async () => {
                    const res = await api<{ ok: boolean; syncConfig: SyncIntervalStatus }>(
                      '/api/admin',
                      json('POST', { action: 'setSyncInterval', intervalSec: selectedIntervalSec })
                    );
                    setSyncConfig(res.syncConfig);
                    notify('Đã gửi yêu cầu đổi chu kỳ đồng bộ qua ThingsBoard.');
                  });
                }}
              >
                <select
                  aria-label="Chọn chu kỳ đồng bộ"
                  value={selectedIntervalSec}
                  disabled={busy || !syncConfig?.configured}
                  onChange={e => setSelectedIntervalSec(Number(e.target.value))}
                >
                  {syncIntervalOptions.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button className={s.primary} disabled={busy || !syncConfig?.configured}>
                  {busy ? 'Đang lưu…' : 'Lưu chu kỳ'}
                </button>
              </form>
            </section>
          </>
        )}
      </main>

      <div
        className={s.toastStack}
        role="region"
        aria-label="Thông báo"
        aria-live="polite"
        onMouseEnter={() => (toastHover.current = true)}
        onMouseLeave={() => (toastHover.current = false)}
      >
        {toasts.map(item => (
          <div key={item.id} className={s.toast} data-tone={item.tone}>
            <span>{item.message}</span>
            <button
              type="button"
              className={s.toastClose}
              aria-label="Đóng thông báo"
              onClick={() => setToasts(prev => prev.filter(t => t.id !== item.id))}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
