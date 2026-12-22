import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyConversation,
  classifyTopicText,
  computeOverviewAnalytics,
  formatHcmDate,
  hcmHourOf,
  queryConversations,
} from '../src/server/adminAnalytics';
import type { Conversation, Message } from '../src/contracts';

test('Vietnamese topic classification covers all 5 real-world categories and fallback', () => {
  assert.equal(classifyTopicText('Cho tôi hỏi đường ra bến xe buýt gần đây'), 'navigation');
  assert.equal(classifyTopicText('Quán cà phê tính tiền chuyển khoản QR bao nhiêu'), 'food_service');
  assert.equal(classifyTopicText('Sinh viên mượn sách thư viện và nộp hồ sơ khoa'), 'study_admin');
  assert.equal(classifyTopicText('Khẩn cấp đưa bác sĩ bệnh viện cấp cứu'), 'emergency_health');
  assert.equal(classifyTopicText('Xin chào bạn, cảm ơn đã giúp tôi hôm nay'), 'daily_chat');
  assert.equal(classifyTopicText('xyz123 abc'), 'other');
});

test('Asia/Ho_Chi_Minh timezone boundary maps 17:00 UTC to 00:00+07:00 next day', () => {
  const utc = Date.parse('2026-12-20T17:00:00.000Z');
  assert.equal(formatHcmDate(utc), '2026-12-21');
  assert.equal(hcmHourOf(utc), 0);
  const afternoonUtc = Date.parse('2026-12-20T07:30:00.000Z');
  assert.equal(formatHcmDate(afternoonUtc), '2026-12-20');
  assert.equal(hcmHourOf(afternoonUtc), 14);
});

test('computeOverviewAnalytics computes period deltas, topics, 24h heatmap, depth, keywords, and insights', () => {
  const nowMs = Date.parse('2026-12-20T10:00:00.000Z'); // 17:00 HCM on 2026-12-20
  const conversations: Conversation[] = [
    {
      id: 'c1',
      title: 'Hỏi đường ra bến xe',
      createdAt: '2026-12-20T07:10:00.000Z', // 14:10 HCM
      updatedAt: '2026-12-20T07:15:00.000Z',
      messageCount: 2,
    },
    {
      id: 'c2',
      title: 'Gọi món cà phê',
      createdAt: '2026-12-19T07:05:00.000Z', // 14:05 HCM
      updatedAt: '2026-12-19T07:20:00.000Z',
      messageCount: 4,
    },
    {
      id: 'c3',
      title: 'Phiên kỳ trước',
      createdAt: '2026-12-10T03:00:00.000Z',
      updatedAt: '2026-12-10T03:05:00.000Z',
      messageCount: 1,
    },
  ];
  const messages: Message[] = [
    { id: 'm1', conversationId: 'c1', text: 'Cho hỏi đường ra bến xe buýt', createdAt: '2026-12-20T07:10:00.000Z', sources: ['sign'] },
    { id: 'm2', conversationId: 'c1', text: 'Đi thẳng ngã tư rẽ trái tới trạm xe buýt', createdAt: '2026-12-20T07:15:00.000Z', sources: ['voice'] },
    { id: 'm3', conversationId: 'c2', text: 'Cho một ly cà phê ít đá', createdAt: '2026-12-19T07:05:00.000Z', sources: ['sign'] },
    { id: 'm4', conversationId: 'c2', text: 'Tính tiền chuyển khoản', createdAt: '2026-12-19T07:10:00.000Z', sources: ['keyboard'] },
    { id: 'm5', conversationId: 'c2', text: 'Cảm ơn nhiều', createdAt: '2026-12-19T07:15:00.000Z', sources: ['sign'] },
    { id: 'm6', conversationId: 'c2', text: 'Hẹn gặp lại', createdAt: '2026-12-19T07:20:00.000Z', sources: ['voice'] },
    { id: 'm7', conversationId: 'c3', text: 'Xin chào', createdAt: '2026-12-10T03:00:00.000Z', sources: ['keyboard'] },
  ];

  assert.equal(classifyConversation(conversations[0], messages.slice(0, 2)), 'navigation');

  const bi = computeOverviewAnalytics({ conversations, messages }, { days: 7, nowMs });
  assert.equal(bi.kpis.conversations.value, 2);
  assert.equal(bi.kpis.conversations.previous, 1);
  assert.equal(bi.kpis.conversations.deltaPct, 100);
  assert.equal(bi.kpis.messages.value, 6);
  assert.equal(bi.kpis.signMessages.value, 3);
  assert.equal(bi.kpis.avgDepth.value, 3);
  assert.equal(bi.peakHour?.hour, 14);
  assert.equal(bi.peakHour?.messages, 6);
  assert.ok(bi.topics.some(t => t.id === 'navigation' && t.conversations === 1));
  assert.ok(bi.topics.some(t => t.id === 'food_service' && t.conversations === 1));
  assert.ok(bi.depthDistribution.some(d => d.bucket === '2-3' && d.count === 1));
  assert.ok(bi.depthDistribution.some(d => d.bucket === '4-6' && d.count === 1));
  assert.ok(bi.topKeywords.length > 0);
  assert.ok(!bi.topKeywords.some(k => k.term === 'tôi' || k.term === 'cho'));
  assert.ok(bi.insights.some(i => i.id === 'peak-hour'));

  const page1 = queryConversations({ conversations, messages }, { topic: 'navigation', page: 1, pageSize: 5 });
  assert.equal(page1.total, 1);
  assert.equal(page1.items[0].id, 'c1');
  assert.equal(page1.items[0].topic, 'navigation');

  const searchRes = queryConversations({ conversations, messages }, { q: 'cà phê', sort: 'messages_desc' });
  assert.equal(searchRes.total, 1);
  assert.equal(searchRes.items[0].id, 'c2');
});
