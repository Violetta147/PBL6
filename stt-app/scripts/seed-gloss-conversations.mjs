import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncConversations } from './conversation-sync.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const lexiconPath = join(__dirname, '..', 'src', 'lib', 'glossLexicon07b.json');
const lexicon = JSON.parse(readFileSync(lexiconPath, 'utf8'));

const ALL_ENTRIES = Object.entries(lexicon).map(([id, entry]) => ({
  id: Number(id),
  ...entry,
}));

function surface(entries) {
  const text = entries.map(entry => entry.text).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function matchesAction(entries) {
  const [verb, object] = entries;
  if (!verb || entries.length > 2) return false;
  if (verb.role === 'action') return entries.length === 1;
  if (verb.role === 'motion') return !object || object.role === 'place';
  return verb.role === 'objectAction' && (!object || (
    (object.pos === 'noun' || object.pos === 'pronoun') && object.role !== 'time'
  ));
}

function readClause(entries, appliedRules) {
  const [subject, ...predicate] = entries;
  if (!subject || predicate.length === 0) return;
  const first = predicate[0];
  if (predicate.length === 1 && first.pos === 'adjective') {
    const personQuality = subject.role === 'person' && first.role === 'personQuality';
    const thingQuality = subject.pos === 'noun' && !subject.role && first.role === 'thingQuality';
    if (personQuality || thingQuality) return entries;
  }
  if (subject.role !== 'person') return;

  if (first.role === 'modal' || first.role === 'negativeModal') {
    if (matchesAction(predicate.slice(1))) return entries;
    return;
  }
  const last = predicate[predicate.length - 1];
  if (last.role === 'negativeModal') {
    const action = predicate.slice(0, -1);
    if (!matchesAction(action)) return;
    appliedRules.push('move-negative-modal');
    return [subject, last, ...action];
  }
  if (matchesAction(predicate)) return entries;
}

export function translateGlossIds(ids) {
  const entries = [];
  const invalidPositions = [];
  for (const [position, id] of ids.entries()) {
    const entry = Number.isInteger(id) ? lexicon[String(id)] : undefined;
    if (entry) entries.push(entry);
    else invalidPositions.push(position);
  }
  if (invalidPositions.length) {
    return { status: 'invalid', text: '', appliedRules: [], invalidPositions };
  }

  const appliedRules = [];
  const timeIndex = entries.findIndex(entry => entry.role === 'time');
  const time = entries[timeIndex];
  let body = entries;
  if (timeIndex === 0) body = entries.slice(1);
  else if (timeIndex > 0 && timeIndex === entries.length - 1) body = entries.slice(0, -1);

  if (!body.some(entry => entry.role === 'time')) {
    const clause = readClause(body, appliedRules);
    if (clause) {
      if (time && timeIndex > 0) appliedRules.push('front-time');
      const sequence = time ? [time, ...clause] : clause;
      return { status: 'translated', text: surface(sequence) + '.', appliedRules };
    }
  }
  return { status: 'literal', text: surface(entries), appliedRules: [] };
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function byPredicate(fn) {
  return ALL_ENTRIES.filter(fn);
}

function byTexts(texts) {
  const set = new Set(texts);
  return ALL_ENTRIES.filter(e => set.has(e.text));
}

const TIMES = byPredicate(e => e.role === 'time');
const PERSONS = byPredicate(e => e.role === 'person');
const MODALS = byPredicate(e => e.role === 'modal');
const NEG_MODALS = byPredicate(e => e.role === 'negativeModal');
const GO_VERB = byPredicate(e => e.role === 'motion');
const OBJ_VERBS = byPredicate(e => e.role === 'objectAction');
const ACTION_VERBS = byPredicate(e => e.role === 'action');
const THING_NOUNS = byPredicate(e => e.pos === 'noun' && !e.role);
const THING_QUALS = byPredicate(e => e.role === 'thingQuality');
const PERSON_QUALS = byPredicate(e => e.role === 'personQuality');

const TOPIC_POOLS = {
  emergency_health: {
    places: byTexts(['bệnh viện']),
    actions: byTexts(['khám bệnh', 'sốt', 'đau', 'mệt', 'ho', 'ngã', 'bệnh']),
    objects: byTexts(['thuốc', 'bác sĩ', 'y tá']),
    verbs: byTexts(['tìm', 'giúp đỡ', 'gọi']),
    replies: [
      'Để mình gọi bác sĩ và chỉ đường đến phòng khám ngay nhé.',
      'Bạn ngồi nghỉ một chút, mình lấy nước và hỗ trợ bạn ngay.',
      'Bệnh viện cách đây khoảng 500 mét, mình có thể đi cùng bạn.',
    ],
  },
  food_service: {
    places: byTexts(['nhà hàng', 'chợ']),
    actions: byTexts(['ăn', 'uống', 'nấu', 'nướng', 'nếm']),
    objects: byTexts(['cà phê', 'bún', 'bánh bao', 'bánh xèo', 'bánh chưng', 'bia', 'trà', 'cơm', 'phở', 'nước']),
    verbs: byTexts(['muốn', 'cần', 'thích', 'nấu', 'nướng', 'nếm', 'uống']),
    replies: [
      'Dạ quán có sẵn món này, bạn muốn dùng tại chỗ hay mang về ạ?',
      'Mình đã ghi món cho bạn rồi, đợi khoảng 5 phút nhé.',
      'Cà phê ít đá hay ít đường bạn nhắn mình điều chỉnh nhé.',
    ],
  },
  study_admin: {
    places: byTexts(['nhà sách', 'công ty']),
    actions: byTexts(['học', 'viết', 'tìm', 'đọc']),
    objects: byTexts(['bút bi', 'bút chì', 'bảng', 'bàn phím', 'sách', 'vở', 'ba lô']),
    verbs: byTexts(['tìm', 'viết', 'giúp đỡ']),
    replies: [
      'Bạn đi thẳng lên tầng 2 sẽ thấy quầy thủ tục và phòng học nhé.',
      'Hồ sơ và bút viết mình đã chuẩn bị sẵn trên bàn cho bạn rồi.',
      'Thầy cô đang ở văn phòng khoa, bạn vào gặp trực tiếp được ạ.',
    ],
  },
  navigation: {
    places: byTexts(['chợ', 'công viên', 'công ty', 'ngân hàng', 'nhà trọ', 'nhà hàng', 'bệnh viện']),
    actions: byTexts(['đi', 'chạy', 'dừng lại']),
    objects: byTexts(['chìa khóa', 'ba lô', 'xe buýt']),
    verbs: byTexts(['tìm']),
    replies: [
      'Bạn đi thẳng qua ngã tư rồi rẽ phải là tới ngay nhé.',
      'Từ đây ra bến và ngân hàng rất gần, đi bộ khoảng 3 phút ạ.',
      'Để mình vẽ sơ đồ đường đi ngắn nhất cho bạn dễ theo dõi.',
    ],
  },
  daily_chat: {
    places: byTexts(['công viên', 'nhà', 'chợ']),
    actions: byTexts(['bơi lội', 'chơi cờ', 'cắm trại', 'hát', 'cười', 'giặt đồ', 'gội đầu']),
    objects: byTexts(['cái áo', 'cái quần', 'con mèo', 'con chó', 'bóng đá', 'cầu lông', 'cái bàn', 'cái ghế']),
    verbs: byTexts(['thích', 'xem', 'tìm', 'giúp đỡ']),
    replies: [
      'Nghe vui quá, cuối tuần rảnh tụi mình hẹn đi cùng nhau nhé!',
      'Hôm nay thời tiết mát mẻ, ra công viên dạo bộ rất thích.',
      'Cảm ơn bạn đã chia sẻ, cần gì thêm cứ nhắn mình nhé!',
    ],
  },
};

export const TOPICS = Object.keys(TOPIC_POOLS);

function buildValidClauseForTopic(topicId) {
  const pool = TOPIC_POOLS[topicId] ?? TOPIC_POOLS.daily_chat;
  const subject = pick(PERSONS);
  const useTime = Math.random() < 0.6;
  const timeFront = Math.random() < 0.5;
  const timeEntry = useTime ? pick(TIMES) : null;

  let core = null;
  const pattern = Math.random();

  if (pattern < 0.35 && pool.places.length && GO_VERB.length) {
    const place = pick(pool.places);
    const go = pick(GO_VERB);
    const mod = Math.random() < 0.5 ? pick(MODALS) : Math.random() < 0.5 ? pick(NEG_MODALS) : null;
    core = mod && mod.role === 'negativeModal' && Math.random() < 0.5
      ? [subject, go, place, mod] // triggers move-negative-modal
      : mod
        ? [subject, mod, go, place]
        : [subject, go, place];
  } else if (pattern < 0.7 && pool.objects.length) {
    const obj = pick(pool.objects);
    const compatibleVerbs = OBJ_VERBS.filter(v => pool.verbs.some(pv => pv.id === v.id));
    const verb = compatibleVerbs.length ? pick(compatibleVerbs) : pick(OBJ_VERBS);
    const mod = Math.random() < 0.45 ? pick(MODALS) : Math.random() < 0.45 ? pick(NEG_MODALS) : null;
    core = mod && mod.role === 'negativeModal' && Math.random() < 0.5
      ? [subject, verb, obj, mod]
      : mod
        ? [subject, mod, verb, obj]
        : [subject, verb, obj];
  } else if (pattern < 0.88) {
    const compatibleActs = ACTION_VERBS.filter(v => pool.actions.some(pa => pa.id === v.id));
    const act = compatibleActs.length ? pick(compatibleActs) : pick(ACTION_VERBS);
    const mod = Math.random() < 0.5 ? pick(MODALS) : null;
    core = mod ? [subject, mod, act] : [subject, act];
  } else if (THING_NOUNS.length && THING_QUALS.length && Math.random() < 0.5) {
    const noun = pool.objects.find(o => o.pos === 'noun' && !o.role) ?? pick(THING_NOUNS);
    core = [noun, pick(THING_QUALS)];
  } else {
    core = [subject, pick(PERSON_QUALS)];
  }

  const sequence = timeEntry
    ? (timeFront ? [timeEntry, ...core] : [...core, timeEntry]) // trailing time triggers front-time
    : core;

  const ids = sequence.map(e => e.id);
  const translated = translateGlossIds(ids);
  if (translated.status !== 'translated') {
    // Deterministic safe fallback guaranteed to pass readClause
    const fallbackIds = [subject.id, pick(MODALS).id, pick(GO_VERB).id, pick(TOPIC_POOLS.navigation.places).id];
    return {
      entries: fallbackIds.map(id => lexicon[String(id)]).map((e, idx) => ({ id: fallbackIds[idx], ...e })),
      translated: translateGlossIds(fallbackIds),
    };
  }
  return { entries: sequence, translated };
}

function buildSignTurnPayload(topicId) {
  const { entries, translated } = buildValidClauseForTopic(topicId);
  const utteranceId = `utt-${randomUUID().slice(0, 8)}`;
  const signGlosses = entries.map((entry, idx) => {
    const score = Number((0.84 + Math.random() * 0.14).toFixed(2));
    return {
      segmentId: `seg-${idx + 1}-${randomUUID().slice(0, 6)}`,
      utteranceId,
      label: entry.label,
      labelId: entry.id,
      originalLabel: entry.label,
      status: 'confirmed',
      top3: [{ label: entry.label, label_id: entry.id, score }],
    };
  });
  const sourceGlossText = signGlosses.map(g => g.label).join(' ').trim();
  return {
    text: translated.text,
    sources: ['sign'],
    signGlosses,
    signSentence: {
      sourceGlossText,
      generatedText: translated.text,
      model: 'gloss-rule-07b',
      requestId: `seed_${randomUUID().replace(/-/g, '')}`,
    },
    glossSummary: `${sourceGlossText} -> ${translated.text}`,
  };
}

export function generateGlossConversation(forcedTopic) {
  const topicId = forcedTopic && TOPIC_POOLS[forcedTopic] ? forcedTopic : pick(TOPICS);
  const pool = TOPIC_POOLS[topicId];
  const turnCount = 2 + Math.floor(Math.random() * 5); // 2 to 6 turns
  const turns = [];
  for (let i = 0; i < turnCount; i++) {
    if (i % 2 === 0) {
      turns.push(buildSignTurnPayload(topicId));
    } else {
      turns.push({
        text: pick(pool.replies),
        sources: [Math.random() < 0.5 ? 'voice' : 'keyboard'],
      });
    }
  }
  return { topicId, turns };
}

function readWorkerEnv() {
  const env = { ...process.env };
  if (env.PBL6_CONVERSATION_SYNC_TOKEN) return env;
  try {
    const raw = readFileSync(join(process.env.HOME || '', '.config/pbl6-sync/worker.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  } catch {
    // Ignore if worker.env is not present.
  }
  return env;
}

export async function flushPendingSync() {
  const env = readWorkerEnv();
  if (!env.PBL6_CONVERSATION_SYNC_TOKEN || !env.PBL6_CONVERSATION_SYNC_URL || !env.PBL6_STT_DATA_DIR) {
    throw new Error('Missing worker.env configuration for conversation sync');
  }
  let totalSynced = 0;
  for (let pass = 0; pass < 15; pass++) {
    const synced = await syncConversations({
      directory: env.PBL6_STT_DATA_DIR,
      endpoint: env.PBL6_CONVERSATION_SYNC_URL,
      token: env.PBL6_CONVERSATION_SYNC_TOKEN,
      device: env.PBL6_CONVERSATION_SYNC_DEVICE || 'pi',
    });
    totalSynced += synced;
    if (synced === 0) break;
  }
  return totalSynced;
}
async function postJson(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: new URL(url).origin },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url} -> HTTP ${res.status}: ${data?.error?.message ?? 'failed'}`);
  return data;
}

async function main() {
  const args = process.argv.slice(2);
  let count = 3;
  let kiosk = 'http://127.0.0.1:3100';
  let topic = 'all';
  let shouldSync = true;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--count' && args[i + 1]) count = Math.max(1, Math.min(30, Number(args[++i]) || 3));
    else if (args[i] === '--kiosk' && args[i + 1]) kiosk = args[++i].replace(/\/+$/, '');
    else if (args[i] === '--topic' && args[i + 1]) topic = args[++i];
    else if (args[i] === '--no-sync') shouldSync = false;
  }

  const created = [];
  for (let i = 0; i < count; i++) {
    const targetTopic = topic === 'all' ? TOPICS[i % TOPICS.length] : topic;
    const conv = generateGlossConversation(targetTopic);
    const [first, ...rest] = conv.turns;
    const initRes = await postJson(`${kiosk}/api/conversations`, 'POST', {
      text: first.text,
      sources: first.sources,
      signGlosses: first.signGlosses,
      signSentence: first.signSentence,
    });
    const convId = initRes.conversation.id;
    await postJson(`${kiosk}/api/conversations/${encodeURIComponent(convId)}`, 'PATCH', {
      sharingEnabled: true,
    });
    for (const msg of rest) {
      await postJson(`${kiosk}/api/conversations/${encodeURIComponent(convId)}/messages`, 'POST', {
        text: msg.text,
        sources: msg.sources,
        ...(msg.signGlosses ? { signGlosses: msg.signGlosses, signSentence: msg.signSentence } : {}),
      });
    }
    created.push({ id: convId, topic: conv.topicId, turns: conv.turns.length, preview: first.glossSummary });
    console.log(`[${i + 1}/${count}] (${conv.topicId}) ${first.glossSummary} [${conv.turns.length} tin nhắn]`);
  }

  if (shouldSync) {
    const syncedOps = await flushPendingSync();
    console.log(`Đã đồng bộ xong ${created.length} hội thoại mới (${syncedOps} thao tác) lên Homelab.`);
  }
}

if (import.meta.main) void main();
