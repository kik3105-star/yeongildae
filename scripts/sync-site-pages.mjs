#!/usr/bin/env node
/**
 * sitemap.xml → lib/site-pages.js
 *
 * 봇 통계(/bot-stats)의 "페이지별 크롤링" 목록이 공개 사이트맵과 항상 같도록
 * sitemap.xml의 <loc> 경로를 그대로 옮겨 lib/site-pages.js를 만듭니다.
 *
 *   node scripts/sync-site-pages.mjs          # lib/site-pages.js 갱신
 *   node scripts/sync-site-pages.mjs --check  # sitemap과 어긋나면 종료코드 1
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sitemapPath = path.join(root, 'sitemap.xml');
const outPath = path.join(root, 'lib', 'site-pages.js');

const xml = readFileSync(sitemapPath, 'utf8');
const locs = [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1].trim());
if (!locs.length) {
  console.error('sitemap.xml에서 <loc> URL을 찾지 못했습니다.');
  process.exit(1);
}

const pages = [];
for (const loc of locs) {
  let p;
  try {
    p = new URL(loc).pathname || '/';
  } catch (e) {
    console.error(`sitemap.xml URL 형식 오류: ${loc}`);
    process.exit(1);
  }
  if (!p.startsWith('/')) p = '/' + p;
  pages.push(p);
}

const unique = new Set(pages);
if (unique.size !== pages.length) {
  console.error('sitemap.xml에 중복 URL이 있습니다.');
  process.exit(1);
}

const body = [
  '// sitemap.xml에서 자동 생성한 봇 통계 페이지 목록입니다. 직접 고치지 마세요.',
  '// 갱신: node scripts/sync-site-pages.mjs · 검사: node scripts/sync-site-pages.mjs --check',
  'export const SITE_PAGES = [',
  ...pages.map((p) => `  '${p.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}',`),
  '];',
  '',
].join('\n');

if (process.argv.includes('--check')) {
  const current = existsSync(outPath) ? readFileSync(outPath, 'utf8') : '';
  if (current !== body) {
    console.error(`lib/site-pages.js가 sitemap.xml(${pages.length}개)과 다릅니다. node scripts/sync-site-pages.mjs 를 실행하세요.`);
    process.exit(1);
  }
  console.log(`OK: lib/site-pages.js == sitemap.xml (${pages.length}개)`);
  process.exit(0);
}

writeFileSync(outPath, body, 'utf8');
console.log(`lib/site-pages.js 갱신 완료: sitemap.xml ${pages.length}개`);
