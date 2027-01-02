/**
 * /api/stats — 봇 방문 통계 (읽기 전용)
 * Upstash Redis REST에서 오늘/누적/일별/경로/최근 기록을 모아 JSON으로 돌려줍니다.
 * BOT_STATS_KEY 환경변수가 있으면 ?key= 값이 같아야 응답합니다.
 */

import { PURPOSES, BOTS, purposeOf, knownBot } from '../lib/bot-catalog.js';
import { SITE_PAGES } from '../lib/site-pages.js';

const P = 'yl:bot';

function kstDate(d) {
  return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function kstStamp(d) {
  return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

// HGETALL 결과를 {필드: 숫자}로 (Upstash REST는 배열/객체 두 형태를 모두 돌려줄 수 있음)
function toCountMap(raw) {
  const out = {};
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (let i = 0; i + 1 < raw.length; i += 2) out[String(raw[i])] = Number(raw[i + 1]) || 0;
  } else if (typeof raw === 'object') {
    for (const k of Object.keys(raw)) out[k] = Number(raw[k]) || 0;
  }
  return out;
}

function sortedPairs(map) {
  return Object.keys(map)
    .map((k) => ({ k, n: map[k] }))
    .sort((a, b) => b.n - a.n);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  const base = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!base || !token) {
    return res.status(500).json({ ok: false, error: 'redis_not_configured' });
  }

  const needKey = process.env.BOT_STATS_KEY || '';
  let given = '';
  try {
    given = new URL(req.url, 'https://x').searchParams.get('key') || '';
  } catch (e) {
    given = '';
  }
  if (!given && req.query && req.query.key) given = String(req.query.key);
  if (needKey && given !== needKey) {
    return res.status(401).json({ ok: false, error: 'unauthorized' });
  }

  const now = new Date();
  const today = kstDate(now);

  const cmds = [
    ['HGETALL', `${P}:total`],
    ['HGETALL', `${P}:day:${today}`],
    ['HGETALL', `${P}:daily`],
    ['HGETALL', `${P}:path`],
    ['LRANGE', `${P}:recent`, 0, 39],
  ];

  let payload;
  try {
    const r = await fetch(`${base}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds),
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) {
      return res.status(502).json({ ok: false, error: 'redis_http_' + r.status });
    }
    payload = await r.json();
  } catch (e) {
    return res.status(504).json({ ok: false, error: 'redis_timeout' });
  }

  const pick = (i) => (Array.isArray(payload) && payload[i] ? payload[i].result : null);

  const totalMap = toCountMap(pick(0));
  const todayMap = toCountMap(pick(1));
  const dailyMap = toCountMap(pick(2));
  const pathMap = toCountMap(pick(3));
  const recentRaw = Array.isArray(pick(4)) ? pick(4) : [];

  const sum = (map) => Object.values(map).reduce((a, b) => a + b, 0);

  // 최근 14일 추이 (기록 없는 날은 0)
  const daily = [];
  for (let i = 13; i >= 0; i--) {
    const d = kstDate(new Date(now.getTime() - i * 86400000));
    daily.push({ d, n: dailyMap[d] || 0 });
  }
  const days = Object.keys(dailyMap).sort();
  const firstDay = days.length ? days[0] : '';

  const yesterday = kstDate(new Date(now.getTime() - 86400000));

  // ── 용도별 구분 ───────────────────────────────────────────
  // Redis 키(봇)에 용도를 붙여 합계와 감시 목록을 만듭니다. 기존에 쌓인 기록도 같은 키라 그대로 포함됩니다.
  const catalog = BOTS.map((b) => ({
    k: b.k,
    label: b.label,
    purpose: b.purpose,
    agg: !!b.agg,
    watch: b.watch !== false,
    n: totalMap[b.k] || 0,
    t: todayMap[b.k] || 0,
  }));

  // 카탈로그에 없는 옛 키도 합계에서 백지지 않게 기타로 붙입니다.
  for (const k of Object.keys(totalMap)) {
    if (!knownBot(k)) {
      catalog.push({ k, label: k, purpose: 'etc', agg: false, watch: false, n: totalMap[k], t: todayMap[k] || 0 });
    }
  }

  const purposeTotals = {};
  const purposeToday = {};
  for (const [k, n] of Object.entries(totalMap)) {
    const p = purposeOf(k);
    purposeTotals[p] = (purposeTotals[p] || 0) + n;
  }
  for (const [k, n] of Object.entries(todayMap)) {
    const p = purposeOf(k);
    purposeToday[p] = (purposeToday[p] || 0) + n;
  }

  const purposes = PURPOSES.map((p) => ({
    k: p.k,
    label: p.label,
    badge: p.badge,
    tone: p.tone,
    desc: p.desc,
    n: purposeTotals[p.k] || 0,
    t: purposeToday[p.k] || 0,
    bots: catalog.filter((b) => b.purpose === p.k),
  }));

  // ── 페이지별 크롤링 현황 ─────────────────────────────────
  // 목록은 sitemap.xml에서 생성한 SITE_PAGES와 100% 같게 내려줍니다(방문 0회 페이지 포함).
  // robots.txt·sitemap.xml·없어진 주소 등 사이트맵 밖 요청은 otherPaths로 따로 냅니다.
  const pageSet = new Set(SITE_PAGES);
  const pathPairs = sortedPairs(pathMap);
  const pages = SITE_PAGES.map((p) => ({ k: p, n: pathMap[p] || 0 }));
  const otherPathPairs = pathPairs.filter((p) => !pageSet.has(p.k));

  const recent = recentRaw
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch (e) {
        return null;
      }
    })
    .filter(Boolean)
    .slice(0, 25)
    .map((o) => ({ t: o.t || '', b: o.b || 'etc', p: o.p || '/', u: o.u || '' }));

  return res.status(200).json({
    ok: true,
    now: kstStamp(now),
    today,
    yesterday,
    totalSum: sum(totalMap),
    todaySum: sum(todayMap),
    yesterdaySum: dailyMap[yesterday] || 0,
    total: sortedPairs(totalMap),
    todayBots: sortedPairs(todayMap),
    daily,
    days,
    firstDay,
    pages,
    pageCount: SITE_PAGES.length,
    pagesSeen: pages.filter((p) => p.n > 0).length,
    otherPaths: otherPathPairs.slice(0, 20),
    otherPathCount: otherPathPairs.length,
    paths: pathPairs.slice(0, 12),
    pathSum: sum(pathMap),
    recent,
    purposes,
    catalog,
    watchedBotCount: BOTS.length,
    visitedBotCount: Object.keys(totalMap).length,
    botCount: Object.keys(totalMap).length,
  });
}
