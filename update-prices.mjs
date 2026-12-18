// 매일 한 번 aT 채소 소매가격을 받아 prices.json에 저장한다.
// 인증키는 환경변수 DATA_GO_KR_KEY로만 받고, 화면이나 파일에 남기지 않는다.
import { readFile, writeFile } from 'node:fs/promises';

const BASE = process.env.PRICE_API || 'https://apis.data.go.kr/B552845/recent/price';
const KEY = (process.env.DATA_GO_KR_KEY || '').trim();
const stop = m => { console.error('실패: ' + m); process.exit(1); };
if (!KEY) stop('인증키가 없습니다. DATA_GO_KR_KEY를 등록하세요.');
// 포털의 Encoding 키와 Decoding 키를 모두 받는다.
const key = /%[0-9A-Fa-f]{2}/.test(KEY) ? KEY : encodeURIComponent(KEY);

// item: 품목명, like: 먼저 찾는 품종명, must: 그 품종이 아니면 쓰지 않음
const WANT = {
  cabbage: { item: ['배추'] }, radish: { item: ['무'] }, spinach: { item: ['시금치'] },
  lettuce: { item: ['상추'], like: '적' }, cucumber: { item: ['오이'], like: '다다기' },
  zucchini: { item: ['호박', '애호박'], like: '애호박', must: true },
  leek: { item: ['파', '대파'], like: '대파', must: true },
  carrot: { item: ['당근'] }, onion: { item: ['양파'] }, potato: { item: ['감자'], like: '수미' }
};
const num = v => { const n = Number(String(v ?? '').replace(/,/g, '')); return n > 0 ? n : null; };
const wait = ms => new Promise(r => setTimeout(r, ms));

async function page(item, no) {
  const q = `serviceKey=${key}&pageNo=${no}&numOfRows=100&returnType=JSON&${encodeURIComponent('cond[item_cd::EQ]')}=${item}`;
  let why = '';
  for (let i = 0; i < 3; i++) {
    if (i) await wait(Number(process.env.RETRY_MS || 20000));
    try {
      const r = await fetch(`${BASE}?${q}`, { signal: AbortSignal.timeout(120000) });
      const t = await r.text();
      let j; try { j = JSON.parse(t); } catch { why = `자료가 아닌 답이 왔습니다 (상태 ${r.status})`; continue; }
      j = j.response || j;
      const code = String(j.header?.resultCode ?? '');
      if (!r.ok || !/^0+$/.test(code)) { why = `상태 ${r.status}, 코드 ${code} ${j.header?.resultMsg ?? ''}`; continue; }
      const it = j.body?.items?.item ?? j.body?.items ?? [];
      return { rows: Array.isArray(it) ? it : [it], total: Number(j.body?.totalCount) || 0 };
    } catch (e) { why = e.name === 'TimeoutError' ? '답이 너무 늦습니다' : '연결하지 못했습니다'; }
  }
  stop(why.replaceAll(KEY, '***').replaceAll(key, '***'));
}
async function all(item) {
  const t0 = Date.now(); let out = [];
  for (let no = 1; no <= 20; no++) {
    const { rows, total } = await page(item, no);
    out = out.concat(rows);
    if (!rows.length || out.length >= total) break;
  }
  console.log(`품목 ${item}: ${out.length}건, ${Math.round((Date.now() - t0) / 1000)}초`);
  return out;
}

// 배추 무 시금치 상추 오이 호박 파 당근 양파 감자
const got = [];
for (const c of ['211', '231', '213', '214', '223', '224', '246', '232', '245', '152']) got.push(...await all(c));
const rows = got
  .filter(r => String(r.se_nm || '').includes('소매') && num(r.exmn_dd_prc));
if (!rows.length) stop('소매가격이 한 건도 없습니다. 이전 가격을 그대로 둡니다.');

const items = {};
for (const [id, w] of Object.entries(WANT)) {
  let c = rows.filter(r => w.item.includes(String(r.item_nm).trim()));
  if (w.like) {
    const m = c.filter(r => `${r.item_nm} ${r.vrty_nm}`.includes(w.like));
    if (m.length || w.must) c = m;
  }
  c.sort((a, b) => String(b.exmn_ymd).localeCompare(String(a.exmn_ymd))
    || (String(b.grd_nm).includes('상품') - String(a.grd_nm).includes('상품')));
  const r = c[0];
  if (!r) { console.log(`없음: ${id}`); continue; }
  items[id] = {
    date: String(r.exmn_ymd).replace(/\D/g, ''), kind: [...new Set([r.item_nm, r.vrty_nm].filter(Boolean))].join(" "), grade: r.grd_nm ?? '',
    unit: `${num(r.unit_sz) ?? ''}${r.unit ?? ''}`, now: num(r.exmn_dd_prc),
    week: num(r.ww1_bfr_prc), month: num(r.mm1_bfr_prc), year: num(r.yy1_bfr_prc)
  };
  const i = items[id];
  console.log(`${i.kind} ${i.grade} ${i.unit}: ${i.now}원 (한 달 전 ${i.month ?? '-'}, 1년 전 ${i.year ?? '-'})`);
}
if (!Object.keys(items).length) {
  console.log('받은 품목명:', [...new Set(rows.map(r => `${r.item_nm}/${r.vrty_nm}`))].join(', '));
  stop('찾는 채소가 없습니다. 이전 가격을 그대로 둡니다.');
}
// 오늘 빠진 채소는 이전 값을 남긴다. 조사 날짜가 함께 있어 앱이 오래된 값을 구별한다.
let old = {}; try { old = JSON.parse(await readFile('prices.json', 'utf8')).items || {}; } catch {}
await writeFile('prices.json', JSON.stringify({ source: 'aT 한국농수산식품유통공사', items: { ...old, ...items } }, null, 1) + '\n');
console.log(`저장했습니다: ${Object.keys(items).length}가지`);
