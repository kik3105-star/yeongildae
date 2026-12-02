/**
 * /api/stats — 봇 방문 통계 (읽기 전용)
 * Upstash Redis REST에서 오늘/누적/일별/경로/최근 기록을 모아 JSON으로 돌려줍니다.
 * BOT_STATS_KEY 환경변수가 있으면 ?key= 값이 같아야 응답합니다.
 */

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

  // (임시) 검증용 테스트 기록 초기화 — 확인 후 제거
  if (new URL(req.url, 'https://x').searchParams.get('reset') === '1') {
    const list = await fetch(`${base}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['KEYS', `${P}:*`]]),
    }).then((r) => r.json());
    const keys = (Array.isArray(list) && list[0] && list[0].result) || [];
    if (keys.length) {
      await fetch(`${base}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([['DEL', ...keys]]),
      });
    }
    return res.status(200).json({ ok: true, deleted: keys });
  }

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
    paths: sortedPairs(pathMap).slice(0, 12),
    pathSum: sum(pathMap),
    recent,
    botCount: Object.keys(totalMap).length,
  });
}
