const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const port = process.env.PORT || 8080;
const pub = (...p) => fs.readFileSync(path.join(__dirname, 'public', ...p));
const HTML = 'text/html; charset=utf-8';

// ── 사람 페이지 (메인페이지 "사람" 메뉴의 순서) ─────────────────────────
const PEOPLE_LIST = [
  ['kyungcheol', '전경철'], ['gyuwan', '임규완'], ['hongjin', '오홍진'],
  ['juyeon', '김주연'], ['jeongmin', '이정민'], ['youngsook', '김영숙'],
  ['yongju', '김용주'], ['seongwon', '왕성원'], ['kyunghee', '김경희'],
  ['areum', '박아름'], ['hyejin', '김혜진'], ['dongseok', '최동석'],
  ['hyunju', '이현주'],
];
const ADMIN = process.env.SAHM_ADMIN || '전경철'; // 새 사람 가입은 이 사람 페이지에서만
// ── 학기(카테고리) — 새 학기는 아래에 한 줄만 추가. from: 이 날부터 가입한 사람은 이 학기로 들어감 ──
// 사람 페이지 주소(/people/영문주소)·로그인·PIN·프롬프트는 학기가 바뀌어도 그대로. 관리자(전경철)는 학기 밖의 따로 된 카테고리
const TERMS = [
  { id: '2026-2', label: '2026-2학기', from: '2026-07-01' },
  { id: '2027-1', label: '2027-1학기', from: '2027-01-01', rating: true }, // rating: 참여자끼리 평점(신선함·기술·사용가능성)
];
const termById = (id) => TERMS.find((t) => t.id === id);
const termOn = (date) => [...TERMS].reverse().find((t) => t.from <= date) || TERMS[0]; // date: YYYY-MM-DD
const currentTerm = () => termOn(kst().slice(0, 10));
const PEOPLE = PEOPLE_LIST.map(([slug, name]) => ({ slug, name, term: name === ADMIN ? null : '2026-2' }));
const SHARED = { slug: 'careworld-in', name: 'careworld-in' }; // 메인페이지(공동 공간) 이름
// 가입한 사람:  [member] slug | 이름 | YYYY-MM-DD HH:MM | 가입시킨 사람 | 학기   (sahm.txt — 학기가 없는 예전 줄은 가입 날짜로 학기를 정함)
let members = [];
const allPeople = () => [...PEOPLE, ...members];
const bySlug = (slug) => allPeople().find((p) => p.slug === slug);
const byNameFn = (name) => allPeople().find((p) => p.name === name);
function loadMembers(text) {
  const seen = new Set(PEOPLE.flatMap((p) => [p.slug, p.name]));
  const list = [];
  for (const raw of text.split('\n')) {
    const m = raw.trim().match(/^\[member\]\s+([a-z0-9-]+)\s*\|\s*([^|]+?)\s*\|(.*)$/);
    if (m && !seen.has(m[1]) && !seen.has(m[2])) {
      const rest = m[3].split('|').map((x) => x.trim()); // [가입 시각, 가입시킨 사람, 학기]
      const term = termById(rest[2]) ? rest[2] : termOn((rest[0] || '').slice(0, 10)).id;
      seen.add(m[1]); seen.add(m[2]); list.push({ slug: m[1], name: m[2], member: true, term });
    }
  }
  members = list;
}

const routes = {
  '/': { type: HTML, body: pub('index.html') },
  '/index.html': { type: HTML, body: pub('index.html') },
  '/login': { type: HTML, body: pub('login.html') },
  '/style.css': { type: 'text/css; charset=utf-8', body: pub('style.css') },
  '/app.js': { type: 'text/javascript; charset=utf-8', body: pub('app.js') },
  '/book-cover.jpg': { type: 'image/jpeg', body: pub('book-cover.jpg') },
};
for (const p of PEOPLE) routes[`/people/${p.slug}`] = { type: HTML, body: pub('people', `${p.slug}.html`) };
const TEMPLATE = pub('people', '_template.html').toString('utf8');
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function memberPage(p) { // 가입한 사람: 페이지 파일이 있으면 그것, 없으면 기본 틀
  const f = path.join(__dirname, 'public', 'people', `${p.slug}.html`);
  if (fs.existsSync(f)) return fs.readFileSync(f);
  return TEMPLATE.replaceAll('{{NAME}}', esc(p.name)).replaceAll('{{INITIAL}}', esc([...p.name][0])).replaceAll('{{SLUG}}', p.slug);
}

// ── 설정 (Cloud Run 환경 변수) ──────────────────────────────────────────
// SESSION_SECRET : (선택) 로그인 쿠키와 PIN 저장값(HMAC)용 비밀 문자열. 없으면 GITHUB_TOKEN 에서 만듦
// GITHUB_TOKEN   : sahmyook-team/sahmyook Contents 읽기·쓰기 권한 토큰 (sahm.txt, pins.json 저장용)
// ROUTINE_TOKEN  : (선택) 예약 작업의 API 트리거 토큰 — 없으면 [프롬프트 실행] 대신 매시 14분 예약 실행으로 처리
const ON_CLOUD_RUN = !!process.env.K_SERVICE;
const REPO = process.env.GITHUB_REPO || 'sahmyook-team/sahmyook';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const ROUTINE_ID = process.env.ROUTINE_ID || 'trig_01P9zA8BMadXpTpabwJjtNTy';
const ROUTINE_FIRE_URL = process.env.ROUTINE_FIRE_URL ||
  `https://api.anthropic.com/v1/claude_code/routines/${ROUTINE_ID}/fire`;
const ROUTINE_BETA = process.env.ROUTINE_BETA || 'experimental-cc-routine-2026-04-01';
// 서명 비밀값: SESSION_SECRET 이 있으면 그것, 없으면 GITHUB_TOKEN 에서 만든 값(토큰을 바꾸면 PIN 을 다시 정해야 함)
const SECRET = process.env.SESSION_SECRET
  || (process.env.GITHUB_TOKEN && crypto.createHash('sha256').update(`sahmyook-session:${process.env.GITHUB_TOKEN}`).digest('hex'))
  || crypto.randomBytes(32).toString('hex');
const SECRET_OK = !!(process.env.SESSION_SECRET || process.env.GITHUB_TOKEN) || !ON_CLOUD_RUN; // Cloud Run 에서는 고정 비밀값이 있어야 PIN 이 유지됨

// ── 공통 도우미 ─────────────────────────────────────────────────────────
const kst = (d = new Date()) => {
  const t = new Date(d.getTime() + 9 * 3600e3).toISOString();
  return `${t.slice(0, 10)} ${t.slice(11, 16)}`;
};
const send = (res, code, obj, headers = {}) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(obj));
};
const readBody = (req, limit = 20000) => new Promise((resolve, reject) => {
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > limit) { reject(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('bad json')); } });
});
const clean = (s, max) => String(s || '').replace(/[\r\n|]+/g, ' ').trim().slice(0, max);

// ── 로그인 (이름 + 4자리 PIN, 서명된 쿠키) ──────────────────────────────
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function makeSession(name) {
  const v = `${Buffer.from(name).toString('base64url')}.${Date.now() + 30 * 864e5}`;
  return `${v}.${sign(v)}`;
}
function readSession(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)sahm_session=([^;]+)/);
  if (!m) return null;
  const [n, exp, sig] = m[1].split('.');
  if (!n || !exp || !sig) return null;
  const expect = sign(`${n}.${exp}`);
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  if (Date.now() > Number(exp)) return null;
  const name = Buffer.from(n, 'base64url').toString();
  return name;
}
const cookie = (req, value, maxAge) => {
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
  return `sahm_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
};
const failures = new Map(); // 이름별 실패 횟수 (PIN 무작위 대입 막기)
function tooMany(name) {
  const f = failures.get(name);
  return f && f.count >= 5 && Date.now() - f.first < 15 * 60e3;
}
function noteFailure(name) {
  const f = failures.get(name);
  if (!f || Date.now() - f.first > 15 * 60e3) failures.set(name, { count: 1, first: Date.now() });
  else f.count += 1;
}

// ── sahm.txt 저장소 (Cloud Run: GitHub, 로컬: data/sahm.txt) ─────────────
const LOCAL_FILE = process.env.SAHM_FILE || path.join(__dirname, 'data', 'sahm.txt');
let cache = { text: null, sha: null, at: 0 };
const gh = (p, opt = {}) => fetch(`https://api.github.com/repos/${REPO}/contents/${p}`, {
  ...opt,
  headers: {
    Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'sahmyook-site',
    ...(opt.headers || {}),
  },
});
const storageMode = () => (process.env.GITHUB_TOKEN ? 'github' : ON_CLOUD_RUN ? 'none' : 'local');

async function readSahm(fresh = false) {
  const mode = storageMode();
  if (mode === 'local') {
    if (!fs.existsSync(LOCAL_FILE)) {
      fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
      fs.copyFileSync(path.join(__dirname, 'sahm.txt'), LOCAL_FILE);
    }
    const text = fs.readFileSync(LOCAL_FILE, 'utf8');
    loadMembers(text);
    return { text, sha: null };
  }
  if (mode === 'none') { const text = fs.readFileSync(path.join(__dirname, 'sahm.txt'), 'utf8'); loadMembers(text); return { text, sha: null }; }
  if (!fresh && cache.text !== null && Date.now() - cache.at < 15e3) return cache;
  const r = await gh(`sahm.txt?ref=${BRANCH}`);
  if (!r.ok) throw new Error(`GitHub 읽기 실패 (${r.status})`);
  const j = await r.json();
  cache = { text: Buffer.from(j.content, 'base64').toString('utf8'), sha: j.sha, at: Date.now() };
  loadMembers(cache.text);
  return cache;
}

async function appendSahm(line, message) {
  const mode = storageMode();
  if (mode === 'none') throw Object.assign(new Error('저장소 연결(GITHUB_TOKEN)이 아직 설정되지 않았습니다. 관리자에게 알려 주세요.'), { code: 503 });
  if (mode === 'local') {
    await readSahm();
    fs.appendFileSync(LOCAL_FILE, (fs.readFileSync(LOCAL_FILE, 'utf8').endsWith('\n') ? '' : '\n') + line + '\n');
    return;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const { text, sha } = await readSahm(true);
    const next = text + (text.endsWith('\n') ? '' : '\n') + line + '\n';
    const r = await gh('sahm.txt', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, content: Buffer.from(next).toString('base64'), sha, branch: BRANCH }),
    });
    if (r.ok) { cache.at = 0; return; }
    if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub 저장 실패 (${r.status})`);
  }
  throw new Error('다른 저장과 겹쳐 저장하지 못했습니다. 잠시 뒤 다시 보내 주세요.');
}

// ── PIN 저장 (각자 정한 PIN — 원문이 아니라 HMAC 값만 pins.json 에 저장) ──
const LOCAL_PINS = path.join(path.dirname(LOCAL_FILE), 'pins.json');
let pinCache = { data: null, sha: null, at: 0 };
const pinHash = (name, pin) => crypto.createHmac('sha256', SECRET).update(`pin:${name}:${pin}`).digest('hex');

async function readPins(fresh = false) {
  const mode = storageMode();
  if (mode === 'local') return { data: fs.existsSync(LOCAL_PINS) ? JSON.parse(fs.readFileSync(LOCAL_PINS, 'utf8')) : {}, sha: null };
  if (mode === 'none') return { data: {}, sha: null };
  if (!fresh && pinCache.data && Date.now() - pinCache.at < 15e3) return pinCache;
  const r = await gh(`pins.json?ref=${BRANCH}`);
  if (r.status === 404) { pinCache = { data: {}, sha: null, at: Date.now() }; return pinCache; }
  if (!r.ok) throw new Error(`GitHub 읽기 실패 (${r.status})`);
  const j = await r.json();
  pinCache = { data: JSON.parse(Buffer.from(j.content, 'base64').toString('utf8') || '{}'), sha: j.sha, at: Date.now() };
  return pinCache;
}

// pins.json 고치기: change(data) 가 새 객체를 돌려주면 저장, null 이면 저장 안 함 (겹치면 최신본으로 다시 시도)
async function writePins(change, message) {
  const mode = storageMode();
  if (mode === 'none') throw Object.assign(new Error('저장소 연결(GITHUB_TOKEN)이 아직 설정되지 않아 PIN을 저장할 수 없습니다. 관리자에게 알려 주세요.'), { code: 503 });
  if (!SECRET_OK) throw Object.assign(new Error('SESSION_SECRET 이 설정되지 않아 PIN을 저장할 수 없습니다. 관리자에게 알려 주세요.'), { code: 503 });
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, sha } = await readPins(true);
    const next = change({ ...data });
    if (!next) return;
    const text = JSON.stringify(next, null, 2) + '\n';
    if (mode === 'local') {
      fs.mkdirSync(path.dirname(LOCAL_PINS), { recursive: true });
      fs.writeFileSync(LOCAL_PINS, text);
      return;
    }
    const r = await gh('pins.json', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, content: Buffer.from(text).toString('base64'), ...(sha ? { sha } : {}), branch: BRANCH }),
    });
    if (r.ok) { pinCache.at = 0; return; }
    if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub 저장 실패 (${r.status})`);
  }
  throw new Error('다른 저장과 겹쳐 저장하지 못했습니다. 잠시 뒤 다시 해 주세요.');
}
async function savePin(name, hash, { onlyIfEmpty }) { // 새 PIN 저장 — 초기화 요청·코드도 함께 지워짐
  await writePins((data) => {
    if (onlyIfEmpty && data[name]) throw Object.assign(new Error(`${name}님의 PIN은 이미 정해져 있습니다. 로그인해 주세요.`), { code: 409 });
    return { ...data, [name]: { h: hash, at: kst() } };
  }, `set PIN: ${bySlugName(name)}`);
}

// ── PIN 초기화 (PIN을 잊은 사람) ────────────────────────────────────────
// 1) 로그인 페이지 [PIN을 잊었어요] → [초기화 요청 보내기]: pins.json 에 requested(시각)만 표시
// 2) 관리자 페이지 [초기화 코드 만들기]: 6자리 코드(24시간)를 만들어 HMAC 값만 저장, 코드는 관리자 화면에 한 번만 보임
// 3) 본인이 로그인 페이지에서 코드 + 새 PIN 두 번 → 새 PIN 저장·로그인. 코드를 쓰기 전까지 예전 PIN도 그대로 됨
const RESET_TTL = 24 * 3600e3;
const resetHash = (name, code) => crypto.createHmac('sha256', SECRET).update(`reset:${name}:${code}`).digest('hex');
const kstAt = (ms) => kst(new Date(ms));
const bySlugName = (name) => (byNameFn(name) ? byNameFn(name).slug : 'unknown');
const badPin = (pin) => !/^\d{4}$/.test(pin) ? 'PIN은 숫자 4자리입니다.'
  : /^(\d)\1{3}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin) ? '1111, 1234처럼 쉬운 숫자는 쓸 수 없어요. 다른 4자리를 정해 주세요.' : null;
const sameHash = (a, b) => a && b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// 웹 프롬프트 줄:   [todo] W<id> | 2026-11-15 14:03 | 전경철 | 프롬프트
// 결과 줄(예약작업): [done] W<id> | 2026-11-15 | 결과 요약   /  [skipped] W<id> | 날짜 | 이유
// careworld-in 공동 프롬프트: [todo] C<id> | 시각 | 이름 | 프롬프트  (결과도 같은 C<id> 로)
// 결재검토 진행 기록: "[approval] A<번호> | YYYY-MM-DD HH:MM | 단계 | 메시지" (결재 내용·이름은 쓰지 않고 건수·시각만)
const approvalRuns = []; // 버튼으로 시작한 실행의 세션 링크 (서버 메모리)
const APPROVAL_END = new Set(['완료', '대상없음', '오류']);
function parseApproval(text) {
  const byId = new Map();
  for (const raw of text.split('\n')) {
    const m = raw.trim().match(/^\[approval\]\s+(A\w+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(.*)$/);
    if (!m) continue;
    if (!byId.has(m[1])) byId.set(m[1], { id: m[1], events: [] });
    byId.get(m[1]).events.push({ at: m[2], stage: m[3].replace(/\s/g, ''), msg: m[4].slice(0, 300) });
  }
  return [...byId.values()].reverse().slice(0, 10).map((r) => {
    const last = r.events[r.events.length - 1];
    const startedAt = new Date(`${r.events[0].at.replace(' ', 'T')}:00+09:00`).getTime();
    let state = APPROVAL_END.has(last.stage) ? (last.stage === '오류' ? 'error' : 'done') : 'running';
    if (state === 'running' && last.stage === '요청' && Date.now() - startedAt > 20 * 60e3) state = 'stale';
    const mem = approvalRuns.find((x) => x.id === r.id);
    return { ...r, state, sessionUrl: mem ? mem.sessionUrl : null };
  });
}

function parseLog(text, name, prefix = 'W') {
  const prompts = [];
  const results = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    let m = line.match(/^\[todo\]\s+([WC]\w+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(.*)$/);
    if (m) {
      if (m[1][0] === prefix && (prefix === 'C' || m[3] === name)) prompts.push({ id: m[1], at: m[2], by: m[3], text: m[4] });
      continue;
    }
    m = line.match(/^\[(done|skipped|running)\]\s+([WC]\w+)\s*\|\s*([^|]+?)\s*\|\s*(.*)$/);
    if (m) results[m[2]] = { status: m[1], at: m[3], note: m[4] };
  }
  return prompts.map((p) => ({ ...p, result: results[p.id] || null }));
}

// ── 실행 버튼 → 예약 작업 즉시 실행 ─────────────────────────────────────
const runs = []; // 최근 실행 기록 (서버 메모리)
const lastFire = {}; // 실행 칸별(사이트 / 결재검토) 마지막 실행 시각
async function fireRoutine(name, text, slot = 'site') {
  if (!process.env.ROUTINE_TOKEN) {
    throw Object.assign(new Error('실행 연결(ROUTINE_TOKEN)이 아직 설정되지 않았습니다. 보낸 프롬프트는 매시 14분 예약 실행 때 처리됩니다.'), { code: 503 });
  }
  const wait = (slot === 'site' ? 90e3 : 30e3) - (Date.now() - (lastFire[slot] || 0));
  if (wait > 0) throw Object.assign(new Error(`방금 실행했습니다. ${Math.ceil(wait / 1000)}초 뒤에 다시 눌러 주세요.`), { code: 429 });
  lastFire[slot] = Date.now();
  const r = await fetch(ROUTINE_FIRE_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.ROUTINE_TOKEN}`,
      'anthropic-beta': ROUTINE_BETA,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text: text || `웹 사이트 실행 버튼 (${name}, ${kst()} KST): sahm.txt 의 [todo] W·C 프롬프트를 지금 처리해 주세요.` }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) { lastFire[slot] = 0; throw new Error(`실행 요청 실패 (${r.status}) ${body.error?.message || ''}`.trim()); }
  const run = {
    at: kst(), by: name,
    sessionUrl: body.claude_code_session_url || body.session_url || null,
    sessionId: body.claude_code_session_id || body.session_id || null,
  };
  runs.unshift(run);
  runs.length = Math.min(runs.length, 30);
  return run;
}

// ── 전경철 음악 듣기: sahmyook/음악 폴더(하위 폴더 포함)의 노래만 Drive 에서 받아 이어 보내기 (sahm_all 요청 58) ──
// 전경철로 로그인한 사람만, 아래 목록(2026-11-26 음악 폴더 1JBDqQnZomZC6n8yVIthxLcd81aQM-K5F 의 mp3 20곡)에 있는 파일만.
// 휴대폰에서 끊기지 않게 구간 재생(Range)을 그대로 넘김. 듣는 기록은 남기지 않음
const MUSIC_OWNER = '전경철';
const MUSIC_IDS = new Set([
  '1Gd3JxZRHS3rVOVkeEdyZPHdc7gIFgz2u',
  '1eVLkLlBTTyvDvF7SL19DHAxh6Nt7ojjY',
  '1TTWOA215yT9DJWGLk8_cqiXei-0GZzgL',
  '1HEkHNWy7tLWqTiN--FaJNxqkf65msgD8',
  '19buM-SjWwIIcDWhs-ilx3ybxySwXSq1u',
  '1Hz_XBVjTCCKkBzd6F1nb3pPdYuJnLDV6',
  '1U0W1xv37eSp9lAiY0R1BGz2HdZdxg87x',
  '15hfP5pjK4ELmIsm6DmittMuxoJYqIJ_s',
  '1nBINpxm0a74gPL4tfWMygahpcye2xJeq',
  '169KsJOiQy7FApL4Jgua6RoezjDio0bM2',
  '1Uyp1lfoCGKDcEFi1Zkem84cOJ2qX8ajw',
  '1NEdB_ZG5jRZ54gZ2JvYbxvrSbpUECW1_',
  '110gTCfMPDvII8uYhBP_Q-yVkuk3yrWrm',
  '1zE-FsB5HteKuDbSe24ahnC38rdY7nyYc',
  '1JsnKkpRer2_H_lCsPh6GavOynQu3oeYE',
  '1zxqhAlfZMRb1cS7he-ffbwG-0npUGBpr',
  '1Uu2J1O6brHfZjK_7DInYyZp28GAtJLXz',
  '1I3rqNrFTcoLgBcPVCM3OISgYogBCjZaY',
  '12Iucp5M9AI2VXM_pW69J9FDdt82TP4lm',
  '1B2qstxKdOVKRfmPJqH20ItUxIwwdLrIZ',
]);
const MUSIC_DL = process.env.MUSIC_DOWNLOAD_BASE || 'https://drive.usercontent.google.com/download';
async function music(req, res, me, id) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'GET 만 됩니다.' });
  if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
  if (me !== MUSIC_OWNER) return send(res, 403, { error: `음악 듣기는 ${MUSIC_OWNER}님만 쓸 수 있습니다.` });
  if (!MUSIC_IDS.has(id)) return send(res, 404, { error: '음악 폴더에 있는 노래가 아닙니다.' });
  const headers = { 'Accept-Encoding': 'identity' };
  const range = String(req.headers.range || '');
  if (/^bytes=\d*-\d*$/.test(range) && range !== 'bytes=-') headers.Range = range;
  const ac = new AbortController();
  res.on('close', () => ac.abort());
  let up;
  try {
    up = await fetch(`${MUSIC_DL}?id=${encodeURIComponent(id)}&export=download&confirm=t`, { headers, redirect: 'follow', signal: ac.signal });
  } catch (e) {
    return send(res, 502, { error: 'Google Drive 에서 노래를 받지 못했습니다.' });
  }
  const ct = up.headers.get('content-type') || '';
  if (![200, 206, 416].includes(up.status) || /text\/html/.test(ct)) {
    if (up.body) up.body.cancel().catch(() => {});
    return send(res, 502, { error: 'Google Drive 에서 노래를 받지 못했습니다.' });
  }
  const out = {
    'Content-Type': /^audio\//.test(ct) ? ct : 'audio/mpeg', 'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
  };
  const len = up.headers.get('content-length'); if (len) out['Content-Length'] = len;
  const cr = up.headers.get('content-range'); if (cr) out['Content-Range'] = cr;
  res.writeHead(up.status, out);
  if (req.method === 'HEAD' || !up.body || up.status === 416) { if (up.body) up.body.cancel().catch(() => {}); return res.end(); }
  require('stream').Readable.fromWeb(up.body).on('error', () => res.destroy()).pipe(res);
}

// ── 카테고리 메뉴: 전경철 · 학기들 · 공지사항 · 문의사항 (v7.0) ──────────
// 모든 HTML 의 <nav class="people-nav">…</nav> 를 보낼 때 이 메뉴로 바꿔 넣음 → 페이지 파일은 고치지 않아도 메뉴가 항상 같음
const NAV_RE = /<nav class="people-nav"[\s\S]*?<\/nav>/;
function navHtml(url) {
  const admin = byNameFn(ADMIN);
  const slug = (url.match(/^\/people\/([a-z0-9-]+)$/) || [])[1];
  const here = slug ? bySlug(slug) : null;
  const termId = here ? here.term : (url.match(/^\/(\d{4}-\d)$/) || [])[1];
  const a = (href, text, exact, inside) => `<li><a href="${href}"${exact ? ' aria-current="page"' : inside ? ' class="on"' : ''}>${esc(text)}</a></li>`;
  let out = '<nav class="people-nav" aria-label="카테고리"><div class="wrap"><span class="people-nav-label">카테고리</span><ul class="cat-nav">';
  if (admin) out += a(`/people/${admin.slug}`, admin.name, here === admin);
  for (const t of TERMS) out += a(`/${t.id}`, t.label, url === `/${t.id}`, termId === t.id);
  out += a('/eval', '12항목 평가', url === '/eval') + a('/notice', '공지사항', url === '/notice') + a('/qna', '문의사항', url === '/qna') + '</ul></div>';
  const t = termById(termId);
  if (t) {
    const list = allPeople().filter((p) => p.term === t.id);
    out += `<div class="wrap term-people"><span class="people-nav-label">${esc(t.label)}</span><ul>`
      + (list.map((p) => a(`/people/${p.slug}`, p.name, p.slug === slug)).join('') || '<li class="term-empty">아직 없음</li>') + '</ul></div>';
  }
  return out + '</nav>';
}
async function sendHtml(res, body, url, code = 200) {
  await readSahm().catch(() => {}); // 가입한 사람 목록(메뉴용) — 못 읽어도 페이지는 보냄
  res.writeHead(code, { 'Content-Type': HTML });
  res.end(String(body).replace(NAV_RE, () => navHtml(url)));
}

// 공통 틀(public/page.html)로 만드는 페이지: 학기 페이지, 공지사항, 문의사항
const PAGE = pub('page.html').toString('utf8');
const page = (title, desc, main, scripts = '') => PAGE.replaceAll('{{TITLE}}', esc(title)).replaceAll('{{DESC}}', esc(desc))
  .replace('{{MAIN}}', () => main).replace('{{SCRIPTS}}', () => scripts);
async function termPage(t) {
  const list = allPeople().filter((p) => p.term === t.id);
  const now = currentTerm().id === t.id;
  const admin = byNameFn(ADMIN);
  const extraFile = path.join(__dirname, 'public', `term-${t.id}.html`); // 학기 페이지에 덧붙이는 내용 (예: 2026-2 평가 매칭표)
  const extra = fs.existsSync(extraFile) ? fs.readFileSync(extraFile, 'utf8') : '';
  const sub = !list.length
    ? `준비 중입니다. 아직 들어온 학생이 없습니다. 새 참여자는 ${esc(ADMIN)}님 페이지의 [새 사람 가입]에서 추가하면 이 학기에 들어옵니다.`
    : now
    ? `이번 학기에 함께하는 사람들의 페이지입니다. 새 참여자는 ${esc(ADMIN)}님 페이지의 [새 사람 가입]에서 추가하면 이 학기에 들어옵니다.`
    : `${esc(t.label)}에 함께한 ${list.length}명의 페이지입니다. 학기가 끝난 뒤에도 페이지 주소와 로그인(PIN)은 그대로이고, 본인 페이지는 계속 프롬프트로 고칠 수 있습니다.`;
  const cards = list.map((p) => `<li><a class="person" href="/people/${p.slug}"><span class="avatar" aria-hidden="true">${esc([...p.name][0])}</span>${esc(p.name)}</a></li>`).join('');
  const main = `<section class="wrap profile" aria-labelledby="term-title">
    <h1 id="term-title">${esc(t.label)}</h1>
    <p class="section-sub">${sub}</p>
    ${list.length ? `<ul class="people">${cards}</ul>` : `<div class="empty-note"><p>아직 이 학기에 가입한 사람이 없습니다.${admin ? ` <a href="/people/${admin.slug}">${esc(ADMIN)}님 페이지</a>에서 가입시키면 여기에 나타납니다.` : ''}</p></div>`}
    <p class="term-links">${t.id === '2026-2' ? '<a href="/eval">12항목 평가</a> · ' : ''}<a href="/login">로그인</a> · <a href="/notice">공지사항</a> · <a href="/qna">문의사항</a></p>
  </section>
${t.rating && list.length ? await ratingTable(t, list) : ''}${extra}`;
  return page(`${t.label} · sahmyook`, `sahmyook ${t.label} 참여자 페이지 모음`, main);
}
const BOARDS = {
  notice: { label: '공지사항', sub: `수업과 사이트에 관한 알림입니다. 글은 ${ADMIN}님이 올리고, 누구나 읽을 수 있습니다.` },
  qna: { label: '문의사항', sub: `궁금한 점이나 안 되는 점을 적어 주세요. 로그인한 참여자는 누구나 글과 답글을 쓸 수 있고, 누구나 읽을 수 있습니다.` },
};
function boardPage(kind) {
  const b = BOARDS[kind];
  const main = `<section class="wrap board" id="board" data-board="${kind}" aria-labelledby="board-title">
    <h1 id="board-title">${b.label}</h1>
    <p class="section-sub">${esc(b.sub)}</p>
    <div id="board-form"></div>
    <p class="term-status" id="board-msg" role="status" aria-live="polite"></p>
    <ul class="board-list" id="board-list" aria-label="${b.label} 글 목록"></ul>
    <noscript><p>게시판을 보려면 자바스크립트를 켜 주세요.</p></noscript>
  </section>`;
  return page(`${b.label} · sahmyook`, `sahmyook ${b.label} 게시판`, main, '<script src="/board.js" defer></script>');
}

// ── 게시판 저장 (board.json — sahm.txt·pins.json 과 같은 방식: Cloud Run 은 GitHub, 로컬은 data/board.json) ──
// { notice: [{ id, at, by, title, body }], qna: [{ id, at, by, title, body, replies: [{ id, at, by, body }] }] }  (새 글이 뒤에 붙음)
const LOCAL_BOARD = path.join(path.dirname(LOCAL_FILE), 'board.json');
let boardCache = { data: null, sha: null, at: 0 };
const normBoard = (d) => ({ notice: Array.isArray(d && d.notice) ? d.notice : [], qna: Array.isArray(d && d.qna) ? d.qna : [] });
const readJsonFile = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8') || '{}') : null);
async function readBoard(fresh = false) {
  const mode = storageMode();
  if (mode === 'local') return { data: normBoard(readJsonFile(LOCAL_BOARD)), sha: null };
  if (mode === 'none') return { data: normBoard(readJsonFile(path.join(__dirname, 'board.json'))), sha: null };
  if (!fresh && boardCache.data && Date.now() - boardCache.at < 15e3) return boardCache;
  const r = await gh(`board.json?ref=${BRANCH}`);
  if (r.status === 404) { boardCache = { data: normBoard(null), sha: null, at: Date.now() }; return boardCache; }
  if (!r.ok) throw new Error(`GitHub 읽기 실패 (${r.status})`);
  const j = await r.json();
  boardCache = { data: normBoard(JSON.parse(Buffer.from(j.content, 'base64').toString('utf8') || '{}')), sha: j.sha, at: Date.now() };
  return boardCache;
}
async function writeBoard(change, message) { // change(data) 가 data 를 고침 (겹치면 최신본으로 다시 시도)
  const mode = storageMode();
  if (mode === 'none') throw Object.assign(new Error('저장소 연결(GITHUB_TOKEN)이 아직 설정되지 않아 글을 저장할 수 없습니다. 관리자에게 알려 주세요.'), { code: 503 });
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, sha } = await readBoard(true);
    const next = JSON.parse(JSON.stringify(data));
    change(next);
    const text = JSON.stringify(next, null, 2) + '\n';
    if (mode === 'local') {
      fs.mkdirSync(path.dirname(LOCAL_BOARD), { recursive: true });
      fs.writeFileSync(LOCAL_BOARD, text);
      return;
    }
    const r = await gh('board.json', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, content: Buffer.from(text).toString('base64'), ...(sha ? { sha } : {}), branch: BRANCH }),
    });
    if (r.ok) { boardCache.at = 0; return; }
    if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub 저장 실패 (${r.status})`);
  }
  throw new Error('다른 저장과 겹쳐 저장하지 못했습니다. 잠시 뒤 다시 해 주세요.');
}
const tidy = (s, max) => String(s || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const lastPost = new Map(); // 이름별 마지막 글 시각 (연달아 올리기 막기)
function postGap(me, ms = 10e3) {
  const wait = ms - (Date.now() - (lastPost.get(me) || 0));
  if (wait > 0) throw Object.assign(new Error(`방금 글을 올렸습니다. ${Math.ceil(wait / 1000)}초 뒤에 다시 해 주세요.`), { code: 429 });
}
const noPost = () => Object.assign(new Error('글을 찾을 수 없습니다. 이미 지워졌을 수 있어요.'), { code: 404 });
async function boardApi(req, res, url, me) {
  const isAdmin = me === ADMIN;
  if (url === '/api/board' && req.method === 'GET') {
    const kind = new URL(req.url, 'http://x').searchParams.get('kind');
    if (!BOARDS[kind]) return send(res, 404, { error: '없는 게시판입니다.' });
    const { data } = await readBoard();
    return send(res, 200, {
      kind, label: BOARDS[kind].label, me, isAdmin, admin: ADMIN, storage: storageMode(),
      canWrite: kind === 'notice' ? isAdmin : !!me, canReply: kind === 'qna' && !!me,
      posts: [...data[kind]].reverse(),
    });
  }
  if (req.method !== 'POST') return send(res, 404, { error: 'Not found' });
  if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
  const b = await readBody(req);
  const kind = b.kind;
  if (!BOARDS[kind]) return send(res, 404, { error: '없는 게시판입니다.' });
  if (url === '/api/board') { // 새 글
    if (kind === 'notice' && !isAdmin) return send(res, 403, { error: `공지사항은 ${ADMIN}님만 올릴 수 있습니다.` });
    const title = clean(b.title, 80);
    const body = tidy(b.body, 3000);
    if (!title) return send(res, 400, { error: '제목을 적어 주세요.' });
    if (!body) return send(res, 400, { error: '내용을 적어 주세요.' });
    postGap(me);
    const id = `${kind === 'notice' ? 'N' : 'Q'}${Date.now().toString(36)}`;
    await writeBoard((d) => { d[kind].push({ id, at: kst(), by: me, title, body, ...(kind === 'qna' ? { replies: [] } : {}) }); }, `board ${kind} ${id}`);
    lastPost.set(me, Date.now());
    return send(res, 200, { id });
  }
  if (url === '/api/board/reply') { // 문의사항 답글
    if (kind !== 'qna') return send(res, 400, { error: '답글은 문의사항에만 달 수 있습니다.' });
    const body = tidy(b.body, 2000);
    if (!body) return send(res, 400, { error: '답글 내용을 적어 주세요.' });
    postGap(`reply:${me}`, 3e3);
    const id = `R${Date.now().toString(36)}`;
    await writeBoard((d) => {
      const post = d.qna.find((x) => x.id === b.id);
      if (!post) throw noPost();
      (post.replies = post.replies || []).push({ id, at: kst(), by: me, body });
    }, `board qna reply ${id}`);
    lastPost.set(`reply:${me}`, Date.now());
    return send(res, 200, { id });
  }
  if (url === '/api/board/delete') { // 글·답글 지우기 — 쓴 사람이나 관리자
    await writeBoard((d) => {
      const i = d[kind].findIndex((x) => x.id === b.id);
      if (i < 0) throw noPost();
      const post = d[kind][i];
      const mine = (x) => isAdmin || x.by === me;
      if (b.replyId) {
        const j = (post.replies || []).findIndex((x) => x.id === b.replyId);
        if (j < 0) throw noPost();
        if (!mine(post.replies[j])) throw Object.assign(new Error('내가 쓴 답글만 지울 수 있습니다.'), { code: 403 });
        post.replies.splice(j, 1);
      } else {
        if (!mine(post)) throw Object.assign(new Error('내가 쓴 글만 지울 수 있습니다.'), { code: 403 });
        d[kind].splice(i, 1);
      }
    }, `board ${kind} delete`);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Not found' });
}

// ── 평점 (v7.3) — rating: true 인 학기의 참여자끼리 서로의 페이지에 점수를 줌 ──────────
// 항목 A 신선함 · B 기술 · C 사용가능성, 각 1~10점. 한 사람이 한 페이지에 한 번(다시 누르면 고쳐짐), 자기 페이지는 못 줌
// ratings.json: { "<페이지 영문주소>": { "<평가자 표시>": { a, b, c, at } } } — 평가자 표시는 이름이 아니라 비밀값으로 만든 값(누가 몇 점 줬는지 파일에 이름으로 남지 않음)
const RATE_ITEMS = [['a', '신선함'], ['b', '기술'], ['c', '사용가능성']];
const LOCAL_RATINGS = path.join(path.dirname(LOCAL_FILE), 'ratings.json');
let rateCache = { data: null, sha: null, at: 0 };
const raterKey = (name) => crypto.createHmac('sha256', SECRET).update(`rater:${name}`).digest('hex').slice(0, 16);
async function readRatings(fresh = false) {
  const mode = storageMode();
  const norm = (d) => (d && typeof d === 'object' && !Array.isArray(d) ? d : {});
  if (mode === 'local') return { data: norm(readJsonFile(LOCAL_RATINGS)), sha: null };
  if (mode === 'none') return { data: norm(readJsonFile(path.join(__dirname, 'ratings.json'))), sha: null };
  if (!fresh && rateCache.data && Date.now() - rateCache.at < 15e3) return rateCache;
  const r = await gh(`ratings.json?ref=${BRANCH}`);
  if (r.status === 404) { rateCache = { data: {}, sha: null, at: Date.now() }; return rateCache; }
  if (!r.ok) throw new Error(`GitHub 읽기 실패 (${r.status})`);
  const j = await r.json();
  rateCache = { data: norm(JSON.parse(Buffer.from(j.content, 'base64').toString('utf8') || '{}')), sha: j.sha, at: Date.now() };
  return rateCache;
}
async function writeRatings(change, message) {
  const mode = storageMode();
  if (mode === 'none' || (mode === 'github' && !SECRET_OK)) throw Object.assign(new Error('저장 설정이 아직 되어 있지 않아 점수를 저장할 수 없습니다. 관리자에게 알려 주세요.'), { code: 503 });
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, sha } = await readRatings(true);
    const next = JSON.parse(JSON.stringify(data));
    change(next);
    const text = JSON.stringify(next, null, 1) + '\n';
    if (mode === 'local') { fs.mkdirSync(path.dirname(LOCAL_RATINGS), { recursive: true }); fs.writeFileSync(LOCAL_RATINGS, text); return; }
    const r = await gh('ratings.json', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, content: Buffer.from(text).toString('base64'), ...(sha ? { sha } : {}), branch: BRANCH }),
    });
    if (r.ok) { rateCache.at = 0; return; }
    if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub 저장 실패 (${r.status})`);
  }
  throw new Error('다른 저장과 겹쳐 저장하지 못했습니다. 잠시 뒤 다시 해 주세요.');
}
const round1 = (n) => Math.round(n * 10) / 10;
function rateSummary(votes) { // votes: { 평가자 표시: { a, b, c } }
  const list = Object.values(votes || {});
  const sum = {}, avg = {};
  for (const [k] of RATE_ITEMS) { sum[k] = list.reduce((t, v) => t + (v[k] || 0), 0); avg[k] = list.length ? round1(sum[k] / list.length) : 0; }
  return { count: list.length, sum, avg, points: sum.a + sum.b + sum.c, total: list.length ? round1((sum.a + sum.b + sum.c) / list.length) : 0 }; // points: 받은 점수 전부 더한 값, total: 한 사람당 평균 합계(30점 만점)
}
const ratingTerm = (p) => (p && p.term && (termById(p.term) || {}).rating ? termById(p.term) : null);
async function ratingApi(req, res, url, me) {
  await readSahm().catch(() => {});
  const items = RATE_ITEMS.map(([key, label]) => ({ key, label }));
  if (url === '/api/rating' && req.method === 'GET') {
    const p = bySlug(new URL(req.url, 'http://x').searchParams.get('person') || '');
    const t = ratingTerm(p);
    if (!t) return send(res, 200, { enabled: false });
    const { data } = await readRatings();
    const meP = me && byNameFn(me);
    const why = !me ? '로그인하면 점수를 줄 수 있습니다.' : me === p.name ? '내 페이지에는 점수를 줄 수 없습니다. 받은 점수만 볼 수 있어요.'
      : !(meP && meP.term === t.id) ? `${t.label} 참여자만 점수를 줄 수 있습니다.` : '';
    const mine = me ? (data[p.slug] || {})[raterKey(me)] : null;
    return send(res, 200, { enabled: true, term: t.label, name: p.name, items, canRate: !why, why, mine: mine ? { a: mine.a, b: mine.b, c: mine.c } : null, ...rateSummary(data[p.slug]) });
  }
  if (url === '/api/rating' && req.method === 'POST') {
    if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
    const b = await readBody(req);
    const p = bySlug(String(b.person || ''));
    const t = ratingTerm(p);
    if (!t) return send(res, 400, { error: '점수를 줄 수 없는 페이지입니다.' });
    if (me === p.name) return send(res, 403, { error: '내 페이지에는 점수를 줄 수 없습니다.' });
    const meP = byNameFn(me);
    if (!(meP && meP.term === t.id)) return send(res, 403, { error: `${t.label} 참여자만 점수를 줄 수 있습니다.` });
    const v = {};
    for (const [k, label] of RATE_ITEMS) {
      v[k] = Number(b[k]);
      if (!Number.isInteger(v[k]) || v[k] < 1 || v[k] > 10) return send(res, 400, { error: `${label} 점수를 1~10 에서 골라 주세요.` });
    }
    const key = raterKey(me);
    await writeRatings((d) => { (d[p.slug] = d[p.slug] || {})[key] = { ...v, at: kst() }; }, `rating ${p.slug}`);
    const { data } = await readRatings(true);
    return send(res, 200, { ok: true, mine: v, ...rateSummary(data[p.slug]) });
  }
  return send(res, 404, { error: 'Not found' });
}
async function ratingTable(t, list) { // 학기 페이지에 넣는 평점 표 (합계 높은 순)
  const { data } = await readRatings().catch(() => ({ data: {} }));
  const rows = list.map((p) => ({ p, s: rateSummary(data[p.slug]) })).sort((x, y) => y.s.total - x.s.total || y.s.count - x.s.count);
  const any = rows.some((r) => r.s.count);
  return `<section class="wrap rating-board" id="rating" aria-labelledby="rating-title">
    <h2 class="section-title" id="rating-title">평점</h2>
    <p class="section-sub">${esc(t.label)} 참여자가 로그인해서 서로의 페이지에 신선함·기술·사용가능성 점수(각 1~10점)를 줍니다. 합계는 세 항목 평균을 더한 값(30점 만점)이고, 점수가 들어올 때마다 바뀝니다.</p>
    ${any ? `<div class="rating-scroll"><table class="rating-table"><thead><tr><th scope="col">순위</th><th scope="col">이름</th>${RATE_ITEMS.map(([, l]) => `<th scope="col">${l}</th>`).join('')}<th scope="col">합계</th><th scope="col">받은 점수</th><th scope="col">평가한 사람</th></tr></thead><tbody>${
      rows.map((r, i) => `<tr><td>${r.s.count ? i + 1 : '–'}</td><th scope="row"><a href="/people/${r.p.slug}#rating">${esc(r.p.name)}</a></th>${RATE_ITEMS.map(([k]) => `<td>${r.s.count ? r.s.avg[k].toFixed(1) : '–'}</td>`).join('')}<td><b>${r.s.count ? r.s.total.toFixed(1) : '–'}</b></td><td>${r.s.count ? r.s.points : '–'}</td><td>${r.s.count}명</td></tr>`).join('')
    }</tbody></table></div>` : `<div class="empty-note"><p>아직 들어온 점수가 없습니다. 참여자 페이지 아래의 [평점] 칸에서 점수를 줄 수 있습니다.</p></div>`}
  </section>`;
}

// ── API ─────────────────────────────────────────────────────────────────
async function api(req, res, url) {
  let me = readSession(req);
  try {
    if (me && !byNameFn(me)) { await readSahm(); if (!byNameFn(me)) me = null; }
    const mu = url.match(/^\/api\/music\/([A-Za-z0-9_-]{10,80})$/);
    if (mu) return await music(req, res, me, mu[1]);
    if (url === '/api/rating') return await ratingApi(req, res, url, me);
    if (url === '/api/board' || url.startsWith('/api/board/')) return await boardApi(req, res, url, me);
    if (url === '/api/people' && req.method === 'GET') {
      await readSahm();
      const { data } = await readPins();
      return send(res, 200, { people: allPeople().map((p) => ({ ...p, hasPin: !!data[p.name] })), admin: ADMIN, shared: SHARED, terms: TERMS.map(({ id, label }) => ({ id, label })) });
    }
    if (url === '/api/me' && req.method === 'GET') {
      return send(res, 200, {
        name: me, slug: me ? byNameFn(me).slug : null, isAdmin: me === ADMIN, admin: ADMIN,
        storage: storageMode(), canRun: !!process.env.ROUTINE_TOKEN,
        terms: TERMS.map(({ id, label }) => ({ id, label })), term: currentTerm().id,
      });
    }
    if (url === '/api/login' && req.method === 'POST') {
      const { name, pin } = await readBody(req);
      await readSahm();
      if (!byNameFn(name)) return send(res, 400, { error: '이름을 목록에서 골라 주세요.' });
      const { data } = await readPins(true);
      if (!data[name]) return send(res, 409, { error: '아직 PIN을 정하지 않았습니다. 사용할 PIN을 먼저 정해 주세요.', needSetup: true });
      if (tooMany(name)) return send(res, 429, { error: 'PIN을 여러 번 틀렸습니다. 15분 뒤에 다시 해 주세요.' });
      if (!/^\d{4}$/.test(String(pin)) || !sameHash(pinHash(name, String(pin)), data[name].h)) {
        noteFailure(name);
        return send(res, 401, { error: 'PIN이 맞지 않습니다.' });
      }
      failures.delete(name);
      return send(res, 200, { name, slug: byNameFn(name).slug }, { 'Set-Cookie': cookie(req, makeSession(name), 30 * 86400) });
    }
    if (url === '/api/pin/setup' && req.method === 'POST') { // 처음 한 번: 내 PIN 정하기
      const { name, pin, pin2 } = await readBody(req);
      await readSahm();
      if (!byNameFn(name)) return send(res, 400, { error: '이름을 목록에서 골라 주세요.' });
      const why = badPin(String(pin || ''));
      if (why) return send(res, 400, { error: why });
      if (String(pin) !== String(pin2)) return send(res, 400, { error: '두 번 넣은 PIN이 서로 다릅니다.' });
      await savePin(name, pinHash(name, String(pin)), { onlyIfEmpty: true });
      return send(res, 200, { name, slug: byNameFn(name).slug }, { 'Set-Cookie': cookie(req, makeSession(name), 30 * 86400) });
    }
    if (url === '/api/pin/change' && req.method === 'POST') { // 로그인한 본인: PIN 바꾸기
      if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
      const { oldPin, pin, pin2 } = await readBody(req);
      const { data } = await readPins(true);
      if (tooMany(me)) return send(res, 429, { error: 'PIN을 여러 번 틀렸습니다. 15분 뒤에 다시 해 주세요.' });
      if (!data[me] || !sameHash(pinHash(me, String(oldPin || '')), data[me].h)) { noteFailure(me); return send(res, 401, { error: '지금 PIN이 맞지 않습니다.' }); }
      const why = badPin(String(pin || ''));
      if (why) return send(res, 400, { error: why });
      if (String(pin) !== String(pin2)) return send(res, 400, { error: '두 번 넣은 새 PIN이 서로 다릅니다.' });
      await savePin(me, pinHash(me, String(pin)), { onlyIfEmpty: false });
      return send(res, 200, { ok: true });
    }
    if (url === '/api/pin/forgot' && req.method === 'POST') { // PIN을 잊음: 관리자에게 초기화 요청 표시
      const { name } = await readBody(req);
      await readSahm();
      if (!byNameFn(name)) return send(res, 400, { error: '이름을 목록에서 골라 주세요.' });
      const { data } = await readPins(true);
      if (!data[name]) return send(res, 409, { error: '아직 PIN을 정하지 않았습니다. 사용할 PIN을 먼저 정해 주세요.', needSetup: true });
      const asked = data[name].requested;
      if (!asked || Date.now() - asked > 6 * 3600e3) { // 같은 사람 요청은 6시간에 한 번만 저장
        await writePins((d) => (d[name] ? { ...d, [name]: { ...d[name], requested: Date.now() } } : null), `PIN reset request: ${bySlugName(name)}`);
      }
      return send(res, 200, { ok: true, admin: ADMIN });
    }
    if (url === '/api/pin/resets' && req.method === 'GET') { // 관리자: 사람별 PIN·초기화 상태
      if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
      if (me !== ADMIN) return send(res, 403, { error: `PIN 초기화는 ${ADMIN}님만 할 수 있습니다.` });
      await readSahm();
      const { data } = await readPins(true);
      const now = Date.now();
      return send(res, 200, {
        people: allPeople().map((p) => {
          const e = data[p.name];
          return {
            name: p.name, slug: p.slug, hasPin: !!e, pinAt: e ? e.at : null,
            requested: e && e.requested && now - e.requested < 7 * 864e5 ? kstAt(e.requested) : null,
            codeUntil: e && e.reset && e.reset.exp > now ? kstAt(e.reset.exp) : null,
          };
        }),
      });
    }
    if (url === '/api/pin/reset-code' && req.method === 'POST') { // 관리자: 6자리 초기화 코드 만들기
      if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
      if (me !== ADMIN) return send(res, 403, { error: `PIN 초기화는 ${ADMIN}님만 할 수 있습니다.` });
      const { name } = await readBody(req);
      await readSahm();
      if (!byNameFn(name)) return send(res, 400, { error: '없는 이름입니다.' });
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
      const exp = Date.now() + RESET_TTL;
      await writePins((d) => {
        if (!d[name]) throw Object.assign(new Error(`${name}님은 아직 PIN을 정하지 않았습니다. 로그인 페이지에서 바로 처음 PIN을 정하면 됩니다.`), { code: 409 });
        const { requested, ...rest } = d[name];
        return { ...d, [name]: { ...rest, reset: { h: resetHash(name, code), exp, by: me } } };
      }, `PIN reset code: ${bySlugName(name)}`);
      failures.delete(`reset:${name}`);
      return send(res, 200, { name, code, until: kstAt(exp) });
    }
    if (url === '/api/pin/reset' && req.method === 'POST') { // 본인: 초기화 코드 + 새 PIN → 저장하고 로그인
      const { name, code, pin, pin2 } = await readBody(req);
      await readSahm();
      if (!byNameFn(name)) return send(res, 400, { error: '이름을 목록에서 골라 주세요.' });
      const key = `reset:${name}`;
      if (tooMany(key)) return send(res, 429, { error: '초기화 코드를 여러 번 틀렸습니다. 15분 뒤에 다시 해 주세요.' });
      const { data } = await readPins(true);
      const r = data[name] && data[name].reset;
      if (!r || r.exp < Date.now()) return send(res, 400, { error: `쓸 수 있는 초기화 코드가 없습니다. ${ADMIN}님에게 새 코드를 받아 주세요. (코드는 만든 뒤 24시간 동안만 쓸 수 있어요)` });
      if (!/^\d{6}$/.test(String(code)) || !sameHash(resetHash(name, String(code)), r.h)) {
        noteFailure(key);
        return send(res, 401, { error: '초기화 코드가 맞지 않습니다.' });
      }
      const why = badPin(String(pin || ''));
      if (why) return send(res, 400, { error: why });
      if (String(pin) !== String(pin2)) return send(res, 400, { error: '두 번 넣은 새 PIN이 서로 다릅니다.' });
      await writePins((d) => {
        const cur = d[name] && d[name].reset;
        if (!cur || cur.h !== r.h) throw Object.assign(new Error('그 사이 초기화 코드가 바뀌었습니다. 새 코드를 받아 주세요.'), { code: 409 });
        return { ...d, [name]: { h: pinHash(name, String(pin)), at: kst() } };
      }, `reset PIN: ${bySlugName(name)}`);
      failures.delete(key);
      failures.delete(name);
      return send(res, 200, { name, slug: byNameFn(name).slug }, { 'Set-Cookie': cookie(req, makeSession(name), 30 * 86400) });
    }
    if (url === '/api/logout' && req.method === 'POST') {
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, '', 0) });
    }
    if (url === '/api/log' && req.method === 'GET') {
      const slug = new URL(req.url, 'http://x').searchParams.get('person');
      const { text } = await readSahm();
      if (slug === SHARED.slug) return send(res, 200, { person: SHARED, prompts: parseLog(text, null, 'C'), runs: runs.slice(0, 10) });
      const p = bySlug(slug);
      if (!p) return send(res, 404, { error: '없는 페이지입니다.' });
      return send(res, 200, { person: p, prompts: parseLog(text, p.name), runs: runs.slice(0, 10) });
    }
    if (url === '/api/prompt' && req.method === 'POST') {
      if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
      const { person, text } = await readBody(req);
      const body = clean(text, 1500);
      if (!body) return send(res, 400, { error: '프롬프트 내용을 적어 주세요.' });
      if (person === SHARED.slug) { // careworld-in 공동 프롬프트: 로그인한 누구나
        const id = `C${Date.now().toString(36)}`;
        await appendSahm(`[todo] ${id} | ${kst()} | ${me} | ${body}`, `careworld-in prompt ${id}`);
        return send(res, 200, { id });
      }
      const p = bySlug(person);
      if (!p) return send(res, 404, { error: '없는 페이지입니다.' });
      if (p.name !== me) return send(res, 403, { error: '프롬프트는 본인 페이지에서만 보낼 수 있습니다.' });
      const id = `W${Date.now().toString(36)}`;
      await appendSahm(`[todo] ${id} | ${kst()} | ${me} | ${body}`, `web prompt ${id}: ${p.slug}`);
      return send(res, 200, { id });
    }
    if (url === '/api/member' && req.method === 'POST') { // 새 사람 가입 — 관리자(전경철)만
      if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
      if (me !== ADMIN) return send(res, 403, { error: `가입은 ${ADMIN}님 페이지에서만 할 수 있습니다.` });
      const b = await readBody(req);
      const name = clean(b.name, 20);
      const slug = String(b.slug || '').trim().toLowerCase();
      if (!/^[가-힣A-Za-z][가-힣A-Za-z0-9 ]{0,19}$/.test(name)) return send(res, 400, { error: '이름은 한글이나 영문으로 1~20자로 적어 주세요.' });
      if (!/^[a-z][a-z0-9-]{1,19}$/.test(slug) || slug === SHARED.slug) return send(res, 400, { error: '페이지 주소는 영문 소문자로 시작하는 2~20자(소문자·숫자·-)로 적어 주세요. 예) minsu' });
      await readSahm(true);
      if (byNameFn(name)) return send(res, 409, { error: `${name}님은 이미 가입되어 있습니다.` });
      if (bySlug(slug)) return send(res, 409, { error: `/people/${slug} 주소는 이미 쓰이고 있습니다.` });
      const term = termById(b.term) ? b.term : currentTerm().id; // 가입하는 학기 (기본: 지금 학기)
      await appendSahm(`[member] ${slug} | ${name} | ${kst()} | ${me} | ${term}`, `add member ${slug}`);
      await readSahm(true);
      return send(res, 200, { slug, name, term, termLabel: termById(term).label, url: `/people/${slug}` });
    }
    if (url === '/api/approval/run' && req.method === 'POST') { // 결재검토 [검토 실행] — 관리자만
      if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
      if (me !== ADMIN) return send(res, 403, { error: `결재검토 실행은 ${ADMIN}님만 할 수 있습니다.` });
      const aid = `A${Date.now().toString(36)}`;
      const run = await fireRoutine(me, `결재검토 실행 버튼 (${me}, ${kst()} KST, 실행번호 ${aid}): Drive 결재 폴더의 결재 파일(zip·낱개 파일)을 approval/ROUTINE.md 대로 지금 검토해 주세요.`, 'approval');
      approvalRuns.unshift({ id: aid, sessionUrl: run.sessionUrl });
      approvalRuns.length = Math.min(approvalRuns.length, 20);
      await appendSahm(`[approval] ${aid} | ${kst()} | 요청 | ${me}님이 검토 실행`, `approval ${aid}: requested`).catch((e) => console.error('approval log:', e.message));
      return send(res, 200, { ...run, id: aid });
    }
    if (url === '/api/approval/status' && req.method === 'GET') { // 결재검토 진행 상황 — 관리자만 (건수·시각만 있음)
      if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
      if (me !== ADMIN) return send(res, 403, { error: `진행 상황은 ${ADMIN}님만 볼 수 있습니다.` });
      const { text } = await readSahm();
      return send(res, 200, { runs: parseApproval(text) });
    }
    if (url === '/api/run' && req.method === 'POST') {
      if (!me) return send(res, 401, { error: '먼저 로그인해 주세요.' });
      const run = await fireRoutine(me);
      return send(res, 200, run);
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    return send(res, e.code || 500, { error: e.message || '오류가 났습니다.' });
  }
}

// 결재검토: careworld-in 과 따로 떨어진 페이지(바로가기 + [검토 실행]). 검토는 예약작업이 Drive 결재 폴더에서 함 (approval/ROUTINE.md)
// 전경철 음악 듣기: 짧은 주소 /music 과 홈 화면 앱(manifest·아이콘) (sahm_all 요청 58). 노래 받기는 로그인 필요(/api/music)
routes['/music.webmanifest'] = { type: 'application/manifest+json; charset=utf-8', body: pub('music.webmanifest') };
routes['/music-icon-192.png'] = { type: 'image/png', body: pub('music-icon-192.png') };
routes['/music-icon-512.png'] = { type: 'image/png', body: pub('music-icon-512.png') };

routes['/home.js'] = { type: 'text/javascript; charset=utf-8', body: pub('home.js') };
routes['/board.js'] = { type: 'text/javascript; charset=utf-8', body: pub('board.js') };
routes['/approval'] = { type: HTML, body: pub('approval', 'index.html') };
routes['/approval/style.css'] = { type: 'text/css; charset=utf-8', body: pub('approval', 'approval.css') };
routes['/approval/app.js'] = { type: 'text/javascript; charset=utf-8', body: pub('approval', 'approval.js') };

http.createServer((req, res) => {
  let url = req.url.split('?')[0].split('#')[0];
  if (url.length > 1 && url.endsWith('/')) url = url.slice(0, -1);
  if (url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (url.startsWith('/api/')) return api(req, res, url);
  if (url === '/music') { res.writeHead(302, { Location: '/people/kyungcheol#music', 'Cache-Control': 'no-store' }); return res.end(); }
  const notFound = () => { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('페이지를 찾을 수 없습니다. / Not found'); };
  const fail = (e) => { console.error(e); if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('잠시 뒤 다시 열어 주세요.'); };
  const r = routes[url];
  if (r && r.type === HTML) return sendHtml(res, r.body, url).catch(fail);
  if (r) { res.writeHead(200, { 'Content-Type': r.type }); return res.end(r.body); }
  if (url === '/eval') return sendHtml(res, page('12항목 평가 · sahmyook', 'sahmyook 사람 중심 검증 기준 12개 항목 평가 — 2026-2학기 평가 매칭표', pub('eval.html').toString('utf8')), url).catch(fail); // 12항목 평가 페이지
  if (BOARDS[url.slice(1)]) return sendHtml(res, boardPage(url.slice(1)), url).catch(fail); // /notice, /qna
  const tm = url.match(/^\/(\d{4}-\d)(?:\/([a-z0-9-]+))?$/); // 학기 페이지 /2026-2, 학기 주소로 들어온 사람 /2026-2/영문주소
  const mm = url.match(/^\/people\/([a-z0-9-]+)$/);
  if ((tm && termById(tm[1])) || mm) {
    return readSahm().catch(() => {}).then(() => {
      if (tm && !tm[2]) return termPage(termById(tm[1])).then((body) => sendHtml(res, body, url));
      if (tm) { // 학기 주소는 원래 주소(/people/영문주소)로 보냄 — 주소는 하나로 유지
        if (!bySlug(tm[2])) return notFound();
        res.writeHead(302, { Location: `/people/${tm[2]}`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      const p = members.find((x) => x.slug === mm[1]);
      if (!p) return notFound();
      return sendHtml(res, memberPage(p), url);
    }).catch(fail);
  }
  notFound();
}).listen(port, () => console.log(`sahmyook listening on ${port} (storage: ${storageMode()})`));
