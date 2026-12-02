/**
 * 영일대횟집 — 검색봇·AI봇 방문 기록 미들웨어
 *
 * 정적 HTML 응답은 건드리지 않고 통과시키며, 검색봇·AI봇의 문서(HTML/XML/TXT) 요청만
 * Upstash Redis(Vercel Storage 연동)에 기록합니다.
 *  - 일반 방문자 요청: Redis 호출 없음(0ms 추가)
 *  - 봇 요청: 응답을 막지 않도록 waitUntil로 비동기 기록(최대 1.5초)
 *  - 어떤 오류가 나도 페이지 응답은 그대로 나가야 합니다(전부 try/catch).
 */

const P = 'yl:bot';

// 봇 판별 규칙 — 위에서부터 먼저 맞는 규칙 사용
const RULES = [
  { k: 'googlebot', re: /Googlebot|Google-InspectionTool|Storebot-Google|GoogleOther|Google-Extended|Mediapartners-Google/i },
  { k: 'bingbot', re: /bingbot|BingPreview|adidxbot/i },
  { k: 'yeti', re: /Yeti/i },
  { k: 'daum', re: /Daumoa|Daum\b|daumcrawler|kakaocrawler/i },
  { k: 'gptbot', re: /GPTBot/i },
  { k: 'oai_search', re: /OAI-SearchBot/i },
  { k: 'chatgpt_user', re: /ChatGPT-User/i },
  { k: 'perplexity', re: /Perplexity/i },
  { k: 'claude', re: /ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai/i },
  { k: 'meta', re: /meta-externalagent|meta-externalfetcher|FacebookBot/i },
  { k: 'snscrap', re: /facebookexternalhit|KakaoTalk-Scrap|Twitterbot|Slackbot|TelegramBot|Discordbot|LinkedInBot|Pinterestbot/i },
  { k: 'applebot', re: /Applebot/i },
  { k: 'amazonbot', re: /Amazonbot/i },
  { k: 'bytespider', re: /Bytespider|TikTokSpider/i },
  { k: 'yandex', re: /YandexBot/i },
  { k: 'ccbot', re: /CCBot/i },
  { k: 'etc', re: /bot|crawler|spider|scrap|fetcher|preview/i },
];

const ASSET_RE = /\.(?:jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|zip)$/i;

export const config = {
  runtime: 'nodejs',
  matcher: [
    '/((?!assets/|fonts/|.*\\.(?:jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|map|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|zip)$).*)',
  ],
};

function kstDate(d) {
  return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function kstStamp(d) {
  return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
}

function normalizePath(path) {
  let p = path || '/';
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  if (p === '/index.html') p = '/';
  return p.slice(0, 180);
}

async function record(bot, path, ua) {
  const base = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!base || !token) return;

  const now = new Date();
  const day = kstDate(now);
  const entry = JSON.stringify({ t: kstStamp(now), b: bot, p: path, u: String(ua).slice(0, 90) });

  const cmds = [
    ['HINCRBY', `${P}:total`, bot, 1],
    ['HINCRBY', `${P}:day:${day}`, bot, 1],
    ['HINCRBY', `${P}:daily`, day, 1],
    ['HINCRBY', `${P}:path`, path, 1],
    ['LPUSH', `${P}:recent`, entry],
    ['LTRIM', `${P}:recent`, 0, 199],
    ['PEXPIRE', `${P}:day:${day}`, 7776000000], // 일별 상세는 90일 보관
  ];

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1500);
  try {
    await fetch(`${base}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export default function middleware(request, context) {
  try {
    const ua = request.headers.get('user-agent') || '';
    if (!ua) return;

    const path = normalizePath(new URL(request.url).pathname);
    if (path.startsWith('/api') || path.startsWith('/bot-stats')) return;
    if (ASSET_RE.test(path)) return;

    const rule = RULES.find((r) => r.re.test(ua));
    if (!rule) return;

    const job = record(rule.k, path, ua).catch(() => {});
    if (context && typeof context.waitUntil === 'function') {
      context.waitUntil(job);
      return;
    }
    return job.then(() => undefined);
  } catch (e) {
    // 기록 실패가 페이지 응답을 막지 않도록 조용히 통과
    return;
  }
}
