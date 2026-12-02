/**
 * 봇 카탈로그 — 용도(purpose) 분류의 단일 출처
 *
 *  · middleware.js : 이 목록의 규칙으로 User-Agent를 판별해 Redis에 기록
 *  · api/stats.js  : 같은 목록으로 용도별 합계·봇 이름·감시 목록을 만들어 내려줌
 *
 *  Redis 키(k)는 2026-12-02 이전 기록과 이어지도록 기존 이름을 그대로 씁니다.
 *  (googlebot, yeti, claude, perplexity …)
 *  같은 UA가 여러 규칙에 걸릴 수 있으므로 배열 순서 = 판별 우선순위입니다.
 *  구체적인 봇을 위에, 포괄적인 봇(etc)을 맨 아래에 둡니다.
 */

export const PURPOSES = [
  { k: 'search', label: '검색엔진', badge: '검색엔진', tone: 'search', desc: '검색 결과에 우리 페이지를 올리려고 오는 봇' },
  { k: 'ai_cite', label: 'AI 실시간 인용', badge: 'AI 인용', tone: 'cite', desc: '챗봇이 답할 때 지금 이 페이지를 실시간으로 읽어 인용하는 봇' },
  { k: 'ai_train', label: 'AI 학습·연구', badge: 'AI 학습', tone: 'train', desc: 'AI 모델 학습·연구용으로 자료를 쌓아가는 봇' },
  { k: 'sns', label: 'SNS 미리보기', badge: 'SNS', tone: 'sns', desc: '카톡·페북 등에 링크를 붙였을 때 미리보기 카드를 만드는 봇' },
  { k: 'etc', label: '기타 봇', badge: '기타', tone: 'etc', desc: '그 밖의 봇·크롤러·수집기' },
];

export const BOTS = [
  // ── 검색엔진 ──────────────────────────────────────────────
  { k: 'googlebot', purpose: 'search', label: '구글 Googlebot', re: /Googlebot|Google-InspectionTool/i, watch: true },
  { k: 'bingbot', purpose: 'search', label: '빙 bingbot', re: /bingbot|BingPreview|adidxbot/i, watch: true },
  { k: 'yeti', purpose: 'search', label: '네이버 Yeti', re: /Yeti/i, watch: true },
  { k: 'daum', purpose: 'search', label: '다음 Daum', re: /Daumoa|Daum\b|daumcrawler|kakaocrawler/i },
  { k: 'applebot', purpose: 'search', label: '애플 Applebot', re: /Applebot(?!-Extended)/i },
  { k: 'yandex', purpose: 'search', label: '얀덱스 YandexBot', re: /YandexBot/i },

  // ── AI 실시간 인용 ────────────────────────────────────────
  { k: 'oai_search', purpose: 'ai_cite', label: '오픈AI 검색 OAI-SearchBot', re: /OAI-SearchBot/i, watch: true },
  { k: 'chatgpt_user', purpose: 'ai_cite', label: 'ChatGPT 사용자 ChatGPT-User', re: /ChatGPT-User/i },
  { k: 'perplexity', purpose: 'ai_cite', label: '퍼플렉시티 PerplexityBot', re: /PerplexityBot/i, watch: true },
  { k: 'perplexity_user', purpose: 'ai_cite', label: '퍼플렉시티 사용자 Perplexity-User', re: /Perplexity-User/i },
  { k: 'claude_search', purpose: 'ai_cite', label: '클로드 검색 Claude-SearchBot', re: /Claude-SearchBot/i },
  { k: 'claude_user', purpose: 'ai_cite', label: '클로드 사용자 Claude-User', re: /Claude-User/i },
  { k: 'duckassist', purpose: 'ai_cite', label: '덕덕고 DuckAssistBot', re: /DuckAssistBot/i },

  // ── AI 학습·연구 ──────────────────────────────────────────
  { k: 'gptbot', purpose: 'ai_train', label: '오픈AI GPTBot', re: /GPTBot/i, watch: true },
  { k: 'claude', purpose: 'ai_train', label: '클로드 ClaudeBot', re: /ClaudeBot|anthropic-ai|Claude-Web/i, watch: true },
  { k: 'google_other', purpose: 'ai_train', label: '구글 GoogleOther·Extended', re: /GoogleOther|Google-Extended|Storebot-Google|Mediapartners-Google/i },
  { k: 'applebot_ext', purpose: 'ai_train', label: '애플 Applebot-Extended', re: /Applebot-Extended/i },
  { k: 'ccbot', purpose: 'ai_train', label: '커먼크롤 CCBot', re: /CCBot/i },
  { k: 'bytespider', purpose: 'ai_train', label: '바이트댄스 Bytespider', re: /Bytespider|TikTokSpider/i },
  { k: 'meta', purpose: 'ai_train', label: '메타 Meta AI', re: /meta-externalagent|meta-externalfetcher|FacebookBot/i },
  { k: 'amazonbot', purpose: 'ai_train', label: '아마존 Amazonbot', re: /Amazonbot/i },

  // ── SNS 미리보기 (여러 SNS 봇을 한 키로 묶어 기록) ──────────
  {
    k: 'snscrap',
    purpose: 'sns',
    label: '카톡·SNS 미리보기 (통합)',
    re: /KakaoTalk-Scrap|facebookexternalhit|Twitterbot|Slackbot|TelegramBot|Discordbot|LinkedInBot|Pinterestbot/i,
    agg: true,
  },

  // ── 기타 ─────────────────────────────────────────────────
  { k: 'etc', purpose: 'etc', label: '기타 봇', re: /bot|crawler|spider|scrap|fetcher|preview/i, agg: true },
];

export const RULES = BOTS.filter((b) => b.re).map((b) => ({ k: b.k, re: b.re }));

const BY_KEY = new Map(BOTS.map((b) => [b.k, b]));

/** User-Agent → 봇 키(문자열) 또는 null */
export function matchBot(ua) {
  const s = String(ua || '');
  if (!s) return null;
  for (const r of RULES) {
    if (r.re.test(s)) return r.k;
  }
  return null;
}

/** 봇 키 → 용도 키 (모르는 키는 기타) */
export function purposeOf(k) {
  const b = BY_KEY.get(k);
  return b ? b.purpose : 'etc';
}

/** 봇 키 → 화면에 보일 이름 */
export function labelOf(k) {
  const b = BY_KEY.get(k);
  return b ? b.label : String(k);
}

/** 봇 키가 카탈로그에 있는지 */
export function knownBot(k) {
  return BY_KEY.has(k);
}
