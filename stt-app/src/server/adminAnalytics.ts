import { MESSAGE_SOURCES, type Conversation, type Message, type MessageSource } from '../contracts';

export type TopicId =
  | 'navigation'
  | 'food_service'
  | 'study_admin'
  | 'emergency_health'
  | 'daily_chat'
  | 'other';

export type DepthBucket = '1' | '2-3' | '4-6' | '7+';

export type ConversationSort =
  | 'updated_desc'
  | 'updated_asc'
  | 'created_desc'
  | 'messages_desc'
  | 'messages_asc'
  | 'title_asc';

export type TopicRule = {
  id: TopicId;
  label: string;
  color: string;
  keywords: readonly string[];
};

const HCM_OFFSET_MS = 7 * 3600000;
const DAY_MS = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const hcmDateFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
});

const viCollator = new Intl.Collator('vi-VN', { numeric: true, sensitivity: 'base' });

export function formatHcmDate(ms: number): string {
  return hcmDateFormatter.format(ms);
}

export function hcmHourOf(ms: number): number {
  return ((Math.floor(ms / 3600000) + 7) % 24 + 24) % 24;
}

function addDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d) + deltaDays * DAY_MS;
  return new Date(utc).toISOString().slice(0, 10);
}

function enumerateDays(from: string, to: string, maxDays = 366): string[] {
  const out: string[] = [];
  let cursor = from;
  while (cursor <= to && out.length < maxDays) {
    out.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return out;
}

function diffDaysInclusive(from: string, to: string): number {
  const a = Date.parse(from + 'T00:00:00Z');
  const b = Date.parse(to + 'T00:00:00Z');
  return Math.max(1, Math.round((b - a) / DAY_MS) + 1);
}

function foldVietnamese(input: string): string {
  return input
    .toLocaleLowerCase('vi-VN')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const TOPIC_RULES: readonly TopicRule[] = [
  {
    id: 'emergency_health',
    label: 'Hỗ trợ khẩn cấp & y tế',
    color: '#f29aa3',
    keywords: [
      'khẩn cấp', 'cấp cứu', 'bệnh viện', 'phòng khám', 'bác sĩ', 'y tá', 'đơn thuốc',
      'bảo hiểm y tế', 'tai nạn', 'nguy hiểm', 'khó thở', 'chóng mặt', 'dị ứng',
      'liên hệ người thân', 'mất đồ', 'bị lạc', 'công an', 'thuốc', 'đau', 'sốt', 'cứu',
    ],
  },
  {
    id: 'study_admin',
    label: 'Học tập & hành chính',
    color: '#b8a1f7',
    keywords: [
      'giảng đường', 'phòng học', 'thư viện', 'mượn sách', 'trả sách', 'thẻ sinh viên',
      'hồ sơ', 'giấy tờ', 'đăng ký', 'nộp bài', 'lịch thi', 'điểm danh', 'giảng viên',
      'văn phòng', 'xác nhận', 'ký tên', 'thủ tục', 'biểu mẫu', 'chứng minh', 'cccd',
      'đồ án', 'pbl', 'học', 'lớp', 'khoa', 'thầy', 'cô', 'bảo vệ',
    ],
  },
  {
    id: 'food_service',
    label: 'Ăn uống & dịch vụ',
    color: '#7ab8f5',
    keywords: [
      'cà phê', 'trà sữa', 'nước uống', 'nước lọc', 'thực đơn', 'menu', 'gọi món',
      'đặt món', 'tính tiền', 'thanh toán', 'hóa đơn', 'giá bao nhiêu', 'bao nhiêu tiền',
      'nhà hàng', 'giảm giá', 'tiền mặt', 'chuyển khoản', 'ít đá', 'ít đường',
      'mang về', 'tại chỗ', 'bánh mì', 'cơm', 'phở', 'bún', 'quán', 'size', 'qr',
    ],
  },
  {
    id: 'navigation',
    label: 'Hỏi đường & di chuyển',
    color: '#71d6c3',
    keywords: [
      'hỏi đường', 'chỉ đường', 'xe buýt', 'bến xe', 'nhà ga', 'sân bay', 'ngã tư',
      'rẽ trái', 'rẽ phải', 'đi thẳng', 'bản đồ', 'ở đâu', 'bao xa', 'gần đây',
      'gửi xe', 'bãi xe', 'lối ra', 'lối vào', 'thang máy', 'phòng số',
      'đường', 'trạm', 'tuyến', 'taxi', 'grab', 'cổng', 'tầng',
    ],
  },
  {
    id: 'daily_chat',
    label: 'Giao tiếp thường nhật',
    color: '#f1cf96',
    keywords: [
      'xin chào', 'chào bạn', 'cảm ơn', 'xin lỗi', 'tạm biệt', 'hẹn gặp',
      'khỏe không', 'vui lòng', 'làm ơn', 'không hiểu', 'nói chậm', 'viết ra',
      'đợi một chút', 'đồng ý', 'không sao', 'bạn cần gì', 'tôi cần', 'giúp tôi',
      'tên là', 'hôm nay', 'ngày mai',
    ],
  },
];

export const TOPIC_CATALOG: Record<TopicId, { id: TopicId; label: string; color: string }> = {
  navigation: { id: 'navigation', label: 'Hỏi đường & di chuyển', color: '#71d6c3' },
  food_service: { id: 'food_service', label: 'Ăn uống & dịch vụ', color: '#7ab8f5' },
  study_admin: { id: 'study_admin', label: 'Học tập & hành chính', color: '#b8a1f7' },
  emergency_health: { id: 'emergency_health', label: 'Hỗ trợ khẩn cấp & y tế', color: '#f29aa3' },
  daily_chat: { id: 'daily_chat', label: 'Giao tiếp thường nhật', color: '#f1cf96' },
  other: { id: 'other', label: 'Chủ đề khác', color: '#657f92' },
};

type CompiledKeyword = {
  exactRegex: RegExp;
  foldedRegex: RegExp | null;
  weight: number;
};

const compiledTopicRules: Array<{ id: TopicId; matchers: CompiledKeyword[] }> = TOPIC_RULES.map(rule => ({
  id: rule.id,
  matchers: rule.keywords.map(keyword => {
    const exact = keyword.toLocaleLowerCase('vi-VN').trim();
    const words = exact.split(/\s+/).length;
    const folded = foldVietnamese(exact);
    return {
      exactRegex: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(exact)}(?![\\p{L}\\p{N}])`, 'u'),
      foldedRegex: words >= 2 && folded !== exact
        ? new RegExp(`(?<![a-z0-9])${escapeRegex(folded)}(?![a-z0-9])`)
        : null,
      weight: words >= 2 ? 2 : 1,
    };
  }),
}));

export function classifyTopicText(text: string): TopicId {
  const normalized = text.toLocaleLowerCase('vi-VN').replace(/\s+/g, ' ').trim();
  if (!normalized) return 'other';
  const folded = foldVietnamese(normalized);

  let bestId: TopicId = 'other';
  let bestScore = 0;

  for (const rule of compiledTopicRules) {
    let score = 0;
    for (const matcher of rule.matchers) {
      if (matcher.exactRegex.test(normalized)) {
        score += matcher.weight;
      } else if (matcher.foldedRegex && matcher.foldedRegex.test(folded)) {
        score += matcher.weight * 0.75;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = rule.id;
    }
  }
  return bestScore > 0 ? bestId : 'other';
}

export function classifyConversation(conversation: Conversation, messages: Message[]): TopicId {
  const combined = [conversation.title, ...messages.map(m => m.text)].join(' ');
  return classifyTopicText(combined);
}

export function depthBucketOf(messageCount: number): DepthBucket {
  if (messageCount <= 1) return '1';
  if (messageCount <= 3) return '2-3';
  if (messageCount <= 6) return '4-6';
  return '7+';
}

const STOP_WORDS = new Set([
  'tôi', 'mình', 'bạn', 'anh', 'chị', 'em', 'chúng', 'họ', 'nó', 'ông', 'bà', 'cô', 'chú',
  'là', 'và', 'hoặc', 'của', 'có', 'không', 'chưa', 'đã', 'đang', 'sẽ', 'cũng', 'vẫn',
  'được', 'cho', 'với', 'tại', 'ở', 'từ', 'đến', 'về', 'trong', 'ngoài', 'trên', 'dưới',
  'này', 'kia', 'đó', 'nọ', 'ấy', 'thì', 'mà', 'nên', 'vì', 'nếu', 'khi', 'lúc', 'để',
  'như', 'rất', 'quá', 'lắm', 'hơn', 'nhất', 'càng', 'một', 'hai', 'ba', 'những', 'các',
  'cái', 'chiếc', 'con', 'người', 'nào', 'gì', 'đâu', 'sao', 'thế', 'nào', 'bao', 'nhiêu',
  'ạ', 'nhé', 'nha', 'ơi', 'vâng', 'dạ', 'ừ', 'ờ', 'rồi', 'xong', 'lại', 'thêm', 'nữa',
  'thôi', 'chỉ', 'đều', 'cả', 'mọi', 'mỗi', 'tất', 'hay', 'bị', 'do', 'theo', 'qua', 'lên',
  'xuống', 'ra', 'vào', 'đi', 'làm', 'nói', 'biết', 'thấy', 'muốn', 'cần', 'phải', 'nên',
  'xin', 'chào', 'hội', 'thoại', 'mới', 'tin', 'nhắn',
]);

function extractKeywordsFromConversations(
  entries: Array<{ id: string; texts: string[] }>,
  limit = 12
): Array<{ term: string; count: number; conversations: number }> {
  const counts = new Map<string, { count: number; convIds: Set<string> }>();

  const recordTerm = (term: string, convId: string) => {
    const existing = counts.get(term);
    if (existing) {
      existing.count += 1;
      existing.convIds.add(convId);
    } else {
      counts.set(term, { count: 1, convIds: new Set([convId]) });
    }
  };

  for (const entry of entries) {
    for (const rawText of entry.texts) {
      const tokens = rawText
        .toLocaleLowerCase('vi-VN')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter(token => token.length >= 2 && !/^\d+$/.test(token));

      for (let i = 0; i < tokens.length; i++) {
        const current = tokens[i];
        if (!STOP_WORDS.has(current)) {
          recordTerm(current, entry.id);
        }
        if (i + 1 < tokens.length) {
          const next = tokens[i + 1];
          if (!STOP_WORDS.has(current) && !STOP_WORDS.has(next)) {
            recordTerm(`${current} ${next}`, entry.id);
          }
        }
      }
    }
  }

  return [...counts.entries()]
    .map(([term, info]) => ({
      term,
      count: info.count,
      conversations: info.convIds.size,
      isBigram: term.includes(' '),
    }))
    .filter(item => item.count >= 1)
    .sort((a, b) => {
      // Slightly prefer recurring bigrams/intent terms when counts tie
      if (b.count !== a.count) return b.count - a.count;
      if (b.conversations !== a.conversations) return b.conversations - a.conversations;
      if (a.isBigram !== b.isBigram) return a.isBigram ? -1 : 1;
      return viCollator.compare(a.term, b.term);
    })
    .slice(0, limit)
    .map(({ term, count, conversations }) => ({ term, count, conversations }));
}

export type OverviewQueryOptions = {
  days?: string | number | null;
  from?: string | null;
  to?: string | null;
  topic?: string | null;
  hour?: string | null;
  nowMs?: number;
};

export type BiAnalyticsPayload = {
  range: {
    days: number | 'all' | 'custom';
    from: string;
    to: string;
    prevFrom: string | null;
    prevTo: string | null;
    label: string;
    activeTopic: TopicId | null;
    activeHour: number | null;
  };
  generatedAt: string;
  kpis: {
    conversations: { value: number; previous: number; deltaPct: number | null; sparkline: number[] };
    messages: { value: number; previous: number; deltaPct: number | null; sparkline: number[] };
    avgDepth: { value: number; previous: number; delta: number; sparkline: number[] };
    signMessages: { value: number; previous: number; deltaPct: number | null; sharePct: number; sparkline: number[] };
  };
  dailyTrend: Array<{ date: string; conversations: number; messages: number; sign: number; other: number }>;
  topics: Array<{ id: TopicId; label: string; color: string; conversations: number; messages: number; sharePct: number }>;
  hourlyHeatmap: Array<{ hour: number; messages: number; conversations: number; sign: number }>;
  peakHour: { hour: number; messages: number } | null;
  depthDistribution: Array<{ bucket: DepthBucket; label: string; count: number; sharePct: number }>;
  topKeywords: Array<{ term: string; count: number; conversations: number }>;
  sources: Record<MessageSource, number>;
  insights: Array<{
    id: string;
    tone: 'info' | 'accent' | 'warning';
    title: string;
    detail: string;
    action?: { label: string; filter: Record<string, string> };
  }>;
};

type EnrichedConversation = {
  conversation: Conversation;
  messages: Message[];
  topic: TopicId;
  sources: MessageSource[];
  activityDate: string;
  activityHour: number;
  depthBucket: DepthBucket;
  preview: string;
};

function enrichData(data: { conversations: Conversation[]; messages: Message[] }): EnrichedConversation[] {
  const byConv = new Map<string, Message[]>();
  for (const msg of data.messages) {
    const list = byConv.get(msg.conversationId);
    if (list) list.push(msg);
    else byConv.set(msg.conversationId, [msg]);
  }

  return data.conversations.map(conversation => {
    const messages = (byConv.get(conversation.id) ?? []).slice().sort((a, b) => {
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    });
    const topic = classifyConversation(conversation, messages);
    const sourceSet = new Set<MessageSource>();
    for (const msg of messages) {
      for (const s of msg.sources) sourceSet.add(s);
    }
    const lastMs = Date.parse(messages.at(-1)?.createdAt || conversation.updatedAt || conversation.createdAt);
    const safeMs = Number.isFinite(lastMs) ? lastMs : Date.now();
    const lastText = (messages.at(-1)?.text || conversation.title || '').trim();
    const preview = lastText.length > 120 ? lastText.slice(0, 117).trimEnd() + '…' : lastText;

    return {
      conversation,
      messages,
      topic,
      sources: [...sourceSet].sort(),
      activityDate: formatHcmDate(safeMs),
      activityHour: hcmHourOf(safeMs),
      depthBucket: depthBucketOf(conversation.messageCount),
      preview,
    };
  });
}

function pctDelta(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function resolveRange(
  enriched: EnrichedConversation[],
  options: OverviewQueryOptions
): {
  mode: number | 'all' | 'custom';
  from: string;
  to: string;
  prevFrom: string | null;
  prevTo: string | null;
  label: string;
} {
  const nowMs = options.nowMs ?? Date.now();
  const today = formatHcmDate(nowMs);
  const rawFrom = options.from && DATE_RE.test(options.from) ? options.from : null;
  const rawTo = options.to && DATE_RE.test(options.to) ? options.to : null;

  if (rawFrom || rawTo) {
    let from = rawFrom ?? addDays(rawTo!, -6);
    let to = rawTo ?? today;
    if (from > to) [from, to] = [to, from];
    const span = diffDaysInclusive(from, to);
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(span - 1));
    return {
      mode: 'custom',
      from,
      to,
      prevFrom,
      prevTo,
      label: `${from.split('-').reverse().join('/')} – ${to.split('-').reverse().join('/')}`,
    };
  }

  if (options.days === 'all') {
    const allDates = enriched.map(e => e.activityDate).filter(Boolean).sort();
    const earliest = allDates[0] ?? addDays(today, -6);
    const from = earliest <= today ? earliest : today;
    return {
      mode: 'all',
      from,
      to: today,
      prevFrom: null,
      prevTo: null,
      label: 'Toàn bộ lịch sử',
    };
  }

  const parsedDays = Number(options.days);
  const days = [7, 14, 30].includes(parsedDays) ? parsedDays : 7;
  const from = addDays(today, -(days - 1));
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(days - 1));
  return {
    mode: days,
    from,
    to: today,
    prevFrom,
    prevTo,
    label: `${days} ngày gần nhất`,
  };
}

export function computeOverviewAnalytics(
  data: { conversations: Conversation[]; messages: Message[] },
  options: OverviewQueryOptions = {}
): BiAnalyticsPayload {
  const nowMs = options.nowMs ?? Date.now();
  const enriched = enrichData(data);
  const range = resolveRange(enriched, options);

  const activeTopic = options.topic && Object.hasOwn(TOPIC_CATALOG, options.topic)
    ? (options.topic as TopicId)
    : null;
  const parsedHour = options.hour !== undefined && options.hour !== null && options.hour !== ''
    ? Number(options.hour)
    : NaN;
  const activeHour = Number.isInteger(parsedHour) && parsedHour >= 0 && parsedHour <= 23
    ? parsedHour
    : null;

  const inRange = (item: EnrichedConversation, from: string, to: string) => {
    const convInWindow = item.activityDate >= from && item.activityDate <= to;
    if (!convInWindow) return false;
    if (activeTopic && item.topic !== activeTopic) return false;
    if (activeHour !== null) {
      const hasHourMsg = item.messages.some(m => {
        const ms = Date.parse(m.createdAt);
        return Number.isFinite(ms) && hcmHourOf(ms) === activeHour;
      });
      if (!hasHourMsg && item.activityHour !== activeHour) return false;
    }
    return true;
  };

  // Unfiltered-by-crossfilter entries in the date window for topic/hour breakdowns so user sees all slices
  const dateWindowItems = enriched.filter(item => item.activityDate >= range.from && item.activityDate <= range.to);
  const currentItems = enriched.filter(item => inRange(item, range.from, range.to));
  const prevItems = range.prevFrom && range.prevTo
    ? enriched.filter(item => inRange(item, range.prevFrom!, range.prevTo!))
    : [];

  const daysList = enumerateDays(range.from, range.to, 90);
  const dailyMap = new Map(
    daysList.map(date => [date, { date, conversations: 0, messages: 0, sign: 0, other: 0 }])
  );

  const sources = Object.fromEntries(MESSAGE_SOURCES.map(source => [source, 0])) as Record<MessageSource, number>;
  let currentMessagesCount = 0;
  let currentSignCount = 0;

  for (const item of currentItems) {
    const convDay = dailyMap.get(item.activityDate);
    if (convDay) convDay.conversations += 1;

    for (const msg of item.messages) {
      const ms = Date.parse(msg.createdAt);
      const msgDate = Number.isFinite(ms) ? formatHcmDate(ms) : item.activityDate;
      const msgHour = Number.isFinite(ms) ? hcmHourOf(ms) : item.activityHour;
      if (msgDate < range.from || msgDate > range.to) continue;
      if (activeHour !== null && msgHour !== activeHour) continue;

      currentMessagesCount += 1;
      const fromSign = msg.sources.includes('sign');
      if (fromSign) currentSignCount += 1;

      const entry = dailyMap.get(msgDate);
      if (entry) {
        entry.messages += 1;
        if (fromSign) entry.sign += 1;
        else entry.other += 1;
      }

      for (const s of new Set(msg.sources)) {
        sources[s] += 1;
      }
    }
  }

  let prevMessagesCount = 0;
  let prevSignCount = 0;
  for (const item of prevItems) {
    for (const msg of item.messages) {
      const ms = Date.parse(msg.createdAt);
      const msgDate = Number.isFinite(ms) ? formatHcmDate(ms) : item.activityDate;
      const msgHour = Number.isFinite(ms) ? hcmHourOf(ms) : item.activityHour;
      if (range.prevFrom && range.prevTo && (msgDate < range.prevFrom || msgDate > range.prevTo)) continue;
      if (activeHour !== null && msgHour !== activeHour) continue;
      prevMessagesCount += 1;
      if (msg.sources.includes('sign')) prevSignCount += 1;
    }
  }

  const convCount = currentItems.length;
  const prevConvCount = prevItems.length;
  const avgDepth = convCount > 0 ? Math.round((currentMessagesCount / convCount) * 10) / 10 : 0;
  const prevAvgDepth = prevConvCount > 0 ? Math.round((prevMessagesCount / prevConvCount) * 10) / 10 : 0;
  const signSharePct = currentMessagesCount > 0
    ? Math.round((currentSignCount / currentMessagesCount) * 1000) / 10
    : 0;

  const dailyTrend = [...dailyMap.values()];
  const sparkWindow = dailyTrend.slice(-14);

  // Topics computed on dateWindowItems (filtered by hour if activeHour is set)
  const topicBuckets = new Map<TopicId, { conversations: number; messages: number }>(
    (Object.keys(TOPIC_CATALOG) as TopicId[]).map(id => [id, { conversations: 0, messages: 0 }])
  );
  const topicSourceItems = activeHour !== null
    ? dateWindowItems.filter(item => item.messages.some(m => hcmHourOf(Date.parse(m.createdAt)) === activeHour) || item.activityHour === activeHour)
    : dateWindowItems;

  for (const item of topicSourceItems) {
    const bucket = topicBuckets.get(item.topic)!;
    bucket.conversations += 1;
    bucket.messages += item.messages.length;
  }

  const totalTopicConvs = Math.max(1, topicSourceItems.length);
  const topics = (Object.keys(TOPIC_CATALOG) as TopicId[])
    .map(id => {
      const meta = TOPIC_CATALOG[id];
      const counts = topicBuckets.get(id)!;
      return {
        id,
        label: meta.label,
        color: meta.color,
        conversations: counts.conversations,
        messages: counts.messages,
        sharePct: topicSourceItems.length ? Math.round((counts.conversations / totalTopicConvs) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.conversations - a.conversations);

  // 24h heatmap computed on dateWindowItems (filtered by topic if activeTopic is set)
  const heatmapSourceItems = activeTopic
    ? dateWindowItems.filter(item => item.topic === activeTopic)
    : dateWindowItems;
  const hourlyHeatmap = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    messages: 0,
    conversations: 0,
    sign: 0,
  }));
  const hourConvSets = Array.from({ length: 24 }, () => new Set<string>());

  for (const item of heatmapSourceItems) {
    for (const msg of item.messages) {
      const ms = Date.parse(msg.createdAt);
      const msgDate = Number.isFinite(ms) ? formatHcmDate(ms) : item.activityDate;
      if (msgDate < range.from || msgDate > range.to) continue;
      const h = Number.isFinite(ms) ? hcmHourOf(ms) : item.activityHour;
      hourlyHeatmap[h].messages += 1;
      if (msg.sources.includes('sign')) hourlyHeatmap[h].sign += 1;
      hourConvSets[h].add(item.conversation.id);
    }
  }
  for (let h = 0; h < 24; h++) {
    hourlyHeatmap[h].conversations = hourConvSets[h].size;
  }

  const topHourEntry = hourlyHeatmap.reduce<{ hour: number; messages: number } | null>((best, curr) => {
    if (curr.messages <= 0) return best;
    if (!best || curr.messages > best.messages) return { hour: curr.hour, messages: curr.messages };
    return best;
  }, null);

  // Depth distribution on currentItems
  const depthLabels: Array<{ bucket: DepthBucket; label: string }> = [
    { bucket: '1', label: '1 tin nhắn' },
    { bucket: '2-3', label: '2–3 tin nhắn' },
    { bucket: '4-6', label: '4–6 tin nhắn' },
    { bucket: '7+', label: '7+ tin nhắn' },
  ];
  const depthCounts = new Map<DepthBucket, number>(depthLabels.map(d => [d.bucket, 0]));
  for (const item of currentItems) {
    depthCounts.set(item.depthBucket, (depthCounts.get(item.depthBucket) ?? 0) + 1);
  }
  const depthDistribution = depthLabels.map(({ bucket, label }) => {
    const c = depthCounts.get(bucket) ?? 0;
    return {
      bucket,
      label,
      count: c,
      sharePct: convCount > 0 ? Math.round((c / convCount) * 1000) / 10 : 0,
    };
  });

  // Top keywords on currentItems
  const topKeywords = extractKeywordsFromConversations(
    currentItems.map(item => ({
      id: item.conversation.id,
      texts: [item.conversation.title, ...item.messages.map(m => m.text)],
    })),
    12
  );

  // Rule-based smart insights from real numbers
  const insights: BiAnalyticsPayload['insights'] = [];
  if (currentMessagesCount === 0 && convCount === 0) {
    insights.push({
      id: 'no-data',
      tone: 'info',
      title: 'Chưa có dữ liệu hội thoại trong khung thời gian này',
      detail: 'Mở rộng khoảng thời gian hoặc chờ Raspberry Pi đồng bộ hội thoại mới về Homelab.',
    });
  } else {
    if (topHourEntry) {
      const hourShare = Math.round((topHourEntry.messages / Math.max(1, currentMessagesCount)) * 100);
      insights.push({
        id: 'peak-hour',
        tone: 'accent',
        title: `Khung giờ cao điểm: ${String(topHourEntry.hour).padStart(2, '0')}:00–${String((topHourEntry.hour + 1) % 24).padStart(2, '0')}:00`,
        detail: `${topHourEntry.messages.toLocaleString('vi-VN')} tin nhắn (${hourShare}% tổng lưu lượng trong kỳ, giờ Việt Nam).`,
        action: { label: 'Lọc khung giờ này', filter: { hour: String(topHourEntry.hour) } },
      });
    }

    const topNamedTopic = topics.find(t => t.id !== 'other' && t.conversations > 0) ?? topics.find(t => t.conversations > 0);
    if (topNamedTopic) {
      insights.push({
        id: 'top-topic',
        tone: 'info',
        title: `Chủ đề nổi bật: ${topNamedTopic.label}`,
        detail: `${topNamedTopic.conversations.toLocaleString('vi-VN')} hội thoại (${topNamedTopic.sharePct}% tổng hội thoại trong kỳ).`,
        action: { label: 'Xem hội thoại', filter: { topic: topNamedTopic.id } },
      });
    }

    const emergency = topics.find(t => t.id === 'emergency_health');
    if (emergency && emergency.conversations > 0) {
      insights.push({
        id: 'emergency-alert',
        tone: 'warning',
        title: `Có ${emergency.conversations.toLocaleString('vi-VN')} hội thoại thuộc Hỗ trợ khẩn cấp & y tế`,
        detail: 'Kiểm tra nhanh nội dung để đánh giá nhu cầu hỗ trợ thực tế tại điểm đặt Raspberry Pi.',
        action: { label: 'Mở danh sách', filter: { topic: 'emergency_health' } },
      });
    }

    if (range.prevFrom && range.prevTo) {
      const signDelta = pctDelta(currentSignCount, prevSignCount);
      insights.push({
        id: 'sign-share',
        tone: 'info',
        title: `Ký hiệu chiếm ${signSharePct}% tổng tin nhắn`,
        detail: signDelta !== null
          ? `${currentSignCount.toLocaleString('vi-VN')} tin nhắn từ ký hiệu (${signDelta >= 0 ? '+' : ''}${signDelta}% so với kỳ trước).`
          : `${currentSignCount.toLocaleString('vi-VN')} tin nhắn từ ký hiệu trong kỳ.`,
      });
    }
  }

  return {
    range: {
      days: range.mode,
      from: range.from,
      to: range.to,
      prevFrom: range.prevFrom,
      prevTo: range.prevTo,
      label: range.label,
      activeTopic,
      activeHour,
    },
    generatedAt: new Date(nowMs).toISOString(),
    kpis: {
      conversations: {
        value: convCount,
        previous: prevConvCount,
        deltaPct: range.prevFrom ? pctDelta(convCount, prevConvCount) : null,
        sparkline: sparkWindow.map(d => d.conversations),
      },
      messages: {
        value: currentMessagesCount,
        previous: prevMessagesCount,
        deltaPct: range.prevFrom ? pctDelta(currentMessagesCount, prevMessagesCount) : null,
        sparkline: sparkWindow.map(d => d.messages),
      },
      avgDepth: {
        value: avgDepth,
        previous: prevAvgDepth,
        delta: Math.round((avgDepth - prevAvgDepth) * 10) / 10,
        sparkline: sparkWindow.map(d => (d.conversations > 0 ? Math.round((d.messages / d.conversations) * 10) / 10 : 0)),
      },
      signMessages: {
        value: currentSignCount,
        previous: prevSignCount,
        deltaPct: range.prevFrom ? pctDelta(currentSignCount, prevSignCount) : null,
        sharePct: signSharePct,
        sparkline: sparkWindow.map(d => d.sign),
      },
    },
    dailyTrend,
    topics,
    hourlyHeatmap,
    peakHour: topHourEntry,
    depthDistribution,
    topKeywords,
    sources,
    insights,
  };
}

export type ConversationListItem = Conversation & {
  topic: TopicId;
  topicLabel: string;
  sources: MessageSource[];
  preview: string;
};

export type ConversationQueryParams = {
  q?: string | null;
  topic?: string | null;
  source?: string | null;
  from?: string | null;
  to?: string | null;
  hour?: string | null;
  depth?: string | null;
  sort?: string | null;
  page?: string | number | null;
  pageSize?: string | number | null;
  maxPageSize?: number;
};

export function queryConversations(
  data: { conversations: Conversation[]; messages: Message[] },
  params: ConversationQueryParams = {}
): {
  items: ConversationListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  generatedAt: string;
} {
  const enriched = enrichData(data);
  const q = (params.q ?? '').trim().toLocaleLowerCase('vi-VN');
  const topic = params.topic && Object.hasOwn(TOPIC_CATALOG, params.topic) ? (params.topic as TopicId) : null;
  const source = params.source && (MESSAGE_SOURCES as readonly string[]).includes(params.source)
    ? (params.source as MessageSource)
    : null;
  const from = params.from && DATE_RE.test(params.from) ? params.from : null;
  const to = params.to && DATE_RE.test(params.to) ? params.to : null;
  const parsedHour = params.hour !== undefined && params.hour !== null && params.hour !== ''
    ? Number(params.hour)
    : NaN;
  const hour = Number.isInteger(parsedHour) && parsedHour >= 0 && parsedHour <= 23 ? parsedHour : null;
  const depth = params.depth && ['1', '2-3', '4-6', '7+'].includes(params.depth)
    ? (params.depth as DepthBucket)
    : null;

  const filtered = enriched.filter(item => {
    if (topic && item.topic !== topic) return false;
    if (source && !item.sources.includes(source)) return false;
    if (depth && item.depthBucket !== depth) return false;
    if (from && item.activityDate < from) return false;
    if (to && item.activityDate > to) return false;
    if (hour !== null) {
      const hasHourMsg = item.messages.some(m => hcmHourOf(Date.parse(m.createdAt)) === hour);
      if (!hasHourMsg && item.activityHour !== hour) return false;
    }
    if (q) {
      const inTitle = item.conversation.title.toLocaleLowerCase('vi-VN').includes(q);
      const inMessages = item.messages.some(m => m.text.toLocaleLowerCase('vi-VN').includes(q));
      if (!inTitle && !inMessages) return false;
    }
    return true;
  });

  const sort = (params.sort ?? 'updated_desc') as ConversationSort;
  filtered.sort((a, b) => {
    switch (sort) {
      case 'updated_asc': {
        const diff = Date.parse(a.conversation.updatedAt) - Date.parse(b.conversation.updatedAt);
        return diff !== 0 ? diff : a.conversation.id.localeCompare(b.conversation.id);
      }
      case 'created_desc': {
        const diff = Date.parse(b.conversation.createdAt) - Date.parse(a.conversation.createdAt);
        return diff !== 0 ? diff : b.conversation.id.localeCompare(a.conversation.id);
      }
      case 'messages_desc': {
        const diff = b.conversation.messageCount - a.conversation.messageCount;
        return diff !== 0 ? diff : Date.parse(b.conversation.updatedAt) - Date.parse(a.conversation.updatedAt);
      }
      case 'messages_asc': {
        const diff = a.conversation.messageCount - b.conversation.messageCount;
        return diff !== 0 ? diff : Date.parse(b.conversation.updatedAt) - Date.parse(a.conversation.updatedAt);
      }
      case 'title_asc':
        return viCollator.compare(a.conversation.title, b.conversation.title);
      case 'updated_desc':
      default: {
        const diff = Date.parse(b.conversation.updatedAt) - Date.parse(a.conversation.updatedAt);
        return diff !== 0 ? diff : b.conversation.id.localeCompare(a.conversation.id);
      }
    }
  });

  const maxLimit = params.maxPageSize ?? 100;
  const rawSize = Number(params.pageSize);
  const pageSize = Number.isFinite(rawSize) && rawSize >= 5 ? Math.min(maxLimit, Math.floor(rawSize)) : 12;
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rawPage = Number(params.page);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(totalPages, Math.floor(rawPage)) : 1;
  const start = (page - 1) * pageSize;

  const items: ConversationListItem[] = filtered.slice(start, start + pageSize).map(item => ({
    ...item.conversation,
    topic: item.topic,
    topicLabel: TOPIC_CATALOG[item.topic].label,
    sources: item.sources,
    preview: item.preview,
  }));

  return {
    items,
    total,
    page,
    pageSize,
    totalPages,
    generatedAt: new Date().toISOString(),
  };
}
