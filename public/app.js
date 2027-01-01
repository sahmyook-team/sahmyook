// sahmyook v7.0 — 로그인 표시, 로그인 페이지, 사람 페이지 프롬프트 창·실행 버튼·터미널 (카테고리 메뉴는 server.js 가 만듦)
(() => {
  const $ = (sel, el = document) => el.querySelector(sel);
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null) el.append(k.nodeType ? k : document.createTextNode(k));
    return el;
  };
  const api = async (url, opt = {}) => {
    const r = await fetch(url, {
      credentials: 'same-origin',
      headers: opt.body ? { 'Content-Type': 'application/json' } : {},
      ...opt,
      body: opt.body ? JSON.stringify(opt.body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `오류 (${r.status})`);
    return j;
  };

  let me = { name: null };
  const DOC_URL = 'https://docs.google.com/document/d/1tJDne4SayMP-kPmeWIrXVFBN_VoGfY7hZAsKZJZHMSY/edit';
  const notReady = () => me.storage === 'none'; // 서버에 저장소(GITHUB_TOKEN)가 아직 없음
  const readyNote = () => h('p', { class: 'ready-note', role: 'note' },
    '로그인·프롬프트 저장 기능은 아직 준비 중입니다. 지금은 ', h('a', { href: DOC_URL, target: '_blank', rel: 'noopener' }, 'sahm_all 문서'),
    '에 요청을 적어 주세요. 매시 14분에 처리되어 사이트에 반영됩니다.');


  // ── 위쪽 메뉴에 로그인 상태 ──────────────────────────────────────────
  function renderNav() {
    const ul = $('.site-nav ul');
    if (!ul) return;
    const old = $('#nav-auth');
    if (old) old.remove();
    const li = h('li', { id: 'nav-auth', class: 'nav-auth' });
    if (me.name) {
      li.append(
        h('a', { href: `/people/${me.slug}`, class: 'nav-me' }, `${me.name}님`),
        h('button', { type: 'button', class: 'nav-logout', onclick: async () => {
          await api('/api/logout', { method: 'POST' }).catch(() => {});
          location.reload();
        } }, '로그아웃'),
      );
    } else {
      li.append(h('a', { href: '/login', 'aria-current': location.pathname === '/login' ? 'page' : false }, '로그인'));
    }
    ul.append(li);
  }

  // ── 로그인 페이지 ────────────────────────────────────────────────────
  async function initLogin() {
    const list = $('#login-names');
    if (!list) return;
    const form = $('#login-form'), pin = $('#login-pin'), pin2 = $('#login-pin2'), btn = $('#login-submit');
    const who = $('#login-who'), msg = $('#login-msg');
    let chosen = null;
    let setup = false; // 처음: 내 PIN 정하기
    const digits = (el, n = 4) => el.addEventListener('input', () => { el.value = el.value.replace(/\D/g, '').slice(0, n); });
    [pin, pin2, $('#change-old'), $('#change-new'), $('#change-new2'), $('#reset-new'), $('#reset-new2')].forEach((el) => el && digits(el));
    const forgotOpen = $('#forgot-open'), forgot = $('#pin-forgot');
    if ($('#reset-code')) digits($('#reset-code'), 6);

    const mode = (isSetup) => {
      setup = isSetup;
      pin2.hidden = !isSetup;
      pin2.required = isSetup;
      pin.placeholder = isSetup ? '새 PIN' : '••••';
      btn.textContent = isSetup ? 'PIN 정하고 로그인' : '로그인';
      if (forgotOpen) forgotOpen.hidden = isSetup || notReady();
      if (forgot) forgot.hidden = true;
      if (notReady()) { who.textContent = `${chosen.name}님, 로그인은 준비가 끝나면 바로 쓸 수 있습니다.`; return; }
      who.textContent = isSetup
        ? `${chosen.name}님은 처음이시네요. 앞으로 쓸 PIN 4자리를 정해서 두 번 넣어 주세요. (1111, 1234처럼 쉬운 숫자는 안 돼요)`
        : `${chosen.name}님의 PIN 4자리를 넣어 주세요.`;
    };

    if (me.name) {
      who.textContent = `지금 ${me.name}님으로 로그인되어 있습니다. 다른 이름으로 바꾸려면 이름을 고르세요.`;
      $('#pin-change').hidden = false;
    }
    if (notReady()) { form.before(readyNote()); }
    const { people, terms = [] } = await api('/api/people');
    const order = (p) => (p.term ? terms.findIndex((t) => t.id === p.term) + 1 : 0); // 관리자 → 학기 순서
    people.sort((a, b) => order(a) - order(b));
    let group = null;
    for (const p of people) {
      if (p.term && p.term !== group) { // 학기 이름 한 줄
        group = p.term;
        list.append(h('li', { class: 'login-group' }, (terms.find((t) => t.id === p.term) || {}).label || p.term));
      }
      list.append(h('li', {}, h('button', {
        type: 'button', class: 'login-name', 'data-name': p.name, 'aria-pressed': 'false',
        onclick: (e) => {
          chosen = p;
          list.querySelectorAll('.login-name').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
          pin.disabled = btn.disabled = notReady();
          pin2.disabled = notReady();
          pin.value = pin2.value = '';
          msg.textContent = '';
          mode(!p.hasPin);
          pin.focus();
        },
      }, p.name, p.hasPin ? null : h('small', { class: 'login-new' }, ' 처음'))));
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!chosen) return;
      if (!/^\d{4}$/.test(pin.value)) { msg.textContent = 'PIN은 숫자 4자리입니다.'; return; }
      if (setup && pin.value !== pin2.value) { msg.textContent = '두 번 넣은 PIN이 서로 다릅니다.'; return; }
      btn.disabled = true;
      msg.textContent = setup ? 'PIN을 저장하는 중…' : '확인하는 중…';
      try {
        const r = setup
          ? await api('/api/pin/setup', { method: 'POST', body: { name: chosen.name, pin: pin.value, pin2: pin2.value } })
          : await api('/api/login', { method: 'POST', body: { name: chosen.name, pin: pin.value } });
        msg.textContent = `${r.name}님, 환영합니다. 내 페이지로 이동합니다.`;
        location.href = `/people/${r.slug}`;
      } catch (err) {
        msg.textContent = err.message;
        btn.disabled = false;
        if (/아직 PIN을 정하지/.test(err.message)) { chosen.hasPin = false; mode(true); }
        if (/이미 정해져/.test(err.message)) { chosen.hasPin = true; mode(false); }
        pin.select();
      }
    });

    // PIN을 잊었어요 → 초기화 요청 · 초기화 코드로 새 PIN 정하기
    if (forgot) {
      const fmsg = $('#reset-msg'), rbtn = $('#reset-submit'), reqBtn = $('#forgot-request');
      forgotOpen.addEventListener('click', () => {
        if (!chosen) return;
        $('#forgot-who').textContent = `${chosen.name}님의 PIN을 다시 정합니다. 초기화 코드를 이미 받았다면 3번부터 하면 됩니다.`;
        fmsg.textContent = '';
        $('#reset-form').reset();
        forgot.hidden = false;
        forgot.scrollIntoView({ behavior: 'smooth', block: 'start' });
        $('#reset-code').focus({ preventScroll: true });
      });
      reqBtn.addEventListener('click', async () => {
        if (!chosen) return;
        reqBtn.disabled = true;
        fmsg.textContent = '요청을 보내는 중…';
        try {
          const r = await api('/api/pin/forgot', { method: 'POST', body: { name: chosen.name } });
          fmsg.textContent = `요청을 보냈습니다. ${r.admin}님에게 6자리 초기화 코드를 받아 아래에 넣어 주세요.`;
        } catch (err) { fmsg.textContent = err.message; }
        reqBtn.disabled = false;
      });
      $('#reset-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!chosen) return;
        const code = $('#reset-code').value, n1 = $('#reset-new').value, n2 = $('#reset-new2').value;
        if (!/^\d{6}$/.test(code)) { fmsg.textContent = '초기화 코드는 숫자 6자리입니다.'; return; }
        if (!/^\d{4}$/.test(n1)) { fmsg.textContent = '새 PIN은 숫자 4자리입니다.'; return; }
        if (n1 !== n2) { fmsg.textContent = '두 번 넣은 새 PIN이 서로 다릅니다.'; return; }
        rbtn.disabled = true;
        fmsg.textContent = '새 PIN을 저장하는 중…';
        try {
          const r = await api('/api/pin/reset', { method: 'POST', body: { name: chosen.name, code, pin: n1, pin2: n2 } });
          fmsg.textContent = `${r.name}님, 새 PIN을 정했습니다. 내 페이지로 이동합니다.`;
          location.href = `/people/${r.slug}`;
        } catch (err) { fmsg.textContent = err.message; rbtn.disabled = false; }
      });
    }

    const change = $('#change-form');
    if (change) change.addEventListener('submit', async (e) => {
      e.preventDefault();
      const cm = $('#change-msg');
      cm.textContent = '바꾸는 중…';
      try {
        await api('/api/pin/change', { method: 'POST', body: { oldPin: $('#change-old').value, pin: $('#change-new').value, pin2: $('#change-new2').value } });
        cm.textContent = 'PIN을 바꿨습니다. 다음 로그인부터 새 PIN을 쓰세요.';
        change.reset();
      } catch (err) { cm.textContent = err.message; }
    });
  }

  // ── 사람 페이지: 프롬프트 창 · 실행 버튼 · 터미널 ─────────────────────
  // ── 새 사람 가입 (관리자 페이지에서만) ──────────────────────────────
  function signupBox() {
    const name = h('input', { type: 'text', maxlength: '20', placeholder: '이름 (예: 홍길동)', 'aria-label': '새 사람 이름', class: 'term-input join-input' });
    const slug = h('input', { type: 'text', maxlength: '20', placeholder: '페이지 주소 영문 (예: gildong)', 'aria-label': '페이지 주소', class: 'term-input join-input', autocapitalize: 'off', spellcheck: 'false' });
    const msg = h('p', { class: 'term-status', role: 'status' });
    const term = h('select', { class: 'term-input join-input join-term', 'aria-label': '가입할 학기' },
      (me.terms || []).map((t) => h('option', { value: t.id, selected: t.id === me.term }, t.label)));
    const btn = h('button', { type: 'button', class: 'btn primary' }, '가입시키기');
    slug.addEventListener('input', () => { slug.value = slug.value.toLowerCase().replace(/[^a-z0-9-]/g, ''); });
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      msg.classList.remove('bad');
      msg.textContent = 'sahm.txt에 저장하는 중…';
      try {
        const r = await api('/api/member', { method: 'POST', body: { name: name.value.trim(), slug: slug.value.trim(), term: term.value } });
        msg.textContent = '';
        msg.append(`${r.name}님을 ${r.termLabel || ''}에 가입시켰습니다. 페이지: `, h('a', { href: r.url }, r.url), ` — ${r.name}님이 로그인 페이지에서 처음 PIN을 정하면 바로 쓸 수 있습니다.`);
        name.value = slug.value = '';
      } catch (e) { msg.textContent = e.message; msg.classList.add('bad'); }
      btn.disabled = false;
    });
    return h('section', { class: 'wrap term join', 'aria-labelledby': 'join-title' },
      h('h2', { id: 'join-title' }, '새 사람 가입'),
      h('p', { class: 'term-note' }, `가입은 ${me.admin}님 페이지에서만 할 수 있습니다. 이름과 페이지 주소(영문)를 넣고 학기를 고르면 sahm.txt에 [member] 한 줄이 저장되고, 그 사람의 페이지와 로그인이 바로 생기며 그 학기 메뉴에 나타납니다.`),
      h('div', { class: 'join-form' }, name, slug, term, btn),
      msg);
  }

  // ── PIN 초기화 (관리자 페이지에서만) ─────────────────────────────────
  function pinResetBox() {
    const list = h('ul', { class: 'pin-reset-list', 'aria-label': '사람별 PIN 상태' });
    const msg = h('p', { class: 'term-status', role: 'status' });
    async function load() {
      try {
        const { people } = await api('/api/pin/resets');
        people.sort((a, b) => (b.requested ? 1 : 0) - (a.requested ? 1 : 0));
        list.textContent = '';
        for (const p of people) {
          const state = p.codeUntil ? `코드 발급됨 · ${p.codeUntil}까지`
            : p.requested ? `🔔 초기화 요청 · ${p.requested}`
            : p.hasPin ? `PIN 있음${p.pinAt ? ` · ${p.pinAt}` : ''}` : 'PIN 아직 없음 (처음 로그인 때 직접 정함)';
          const out = h('span', { class: 'pin-reset-out' });
          const btn = h('button', { type: 'button', class: 'btn ghost' }, p.codeUntil ? '코드 다시 만들기' : '초기화 코드 만들기');
          btn.addEventListener('click', async () => {
            btn.disabled = true;
            msg.classList.remove('bad');
            msg.textContent = `${p.name}님의 초기화 코드를 만드는 중…`;
            try {
              const r = await api('/api/pin/reset-code', { method: 'POST', body: { name: p.name } });
              out.textContent = '';
              out.append(h('b', { class: 'pin-reset-code' }, r.code), ` ${r.until}까지`);
              msg.textContent = `${r.name}님에게 코드 ${r.code}를 전화나 직접 알려 주세요. 로그인 페이지 [PIN을 잊었어요]에서 이 코드로 새 PIN을 정합니다. 이 코드는 다시 볼 수 없어요.`;
            } catch (e) { msg.textContent = e.message; msg.classList.add('bad'); }
            btn.disabled = false;
          });
          list.append(h('li', { class: `pin-reset-row${p.requested ? ' asked' : ''}` },
            h('span', {}, h('b', {}, p.name), h('small', {}, ` ${state}`)),
            out,
            p.hasPin ? btn : null));
        }
      } catch (e) { msg.textContent = e.message; msg.classList.add('bad'); }
    }
    load();
    return h('section', { class: 'wrap term join', 'aria-labelledby': 'pinreset-title' },
      h('h2', { id: 'pinreset-title' }, 'PIN 재설정 (잊은 사람)'),
      h('p', { class: 'term-note' }, 'PIN을 잊은 사람이 로그인 페이지에서 [초기화 요청 보내기]를 누르면 여기에 🔔 표시가 생깁니다. [초기화 코드 만들기]로 6자리 코드를 만들어 본인에게 직접 알려 주세요. 본인이 그 코드로 새 PIN을 정하기 전까지는 예전 PIN도 그대로 쓸 수 있습니다.'),
      h('p', {}, h('button', { type: 'button', class: 'btn ghost', onclick: () => { msg.textContent = ''; load(); } }, '새로고침')),
      list, msg);
  }

  // ── 평점 (v7.3): 평점을 쓰는 학기(2027-1~) 사람 페이지에 [평점] 칸 ──────────
  function initRating() {
    const m = location.pathname.match(/^\/people\/([a-z0-9-]+)\/?$/);
    const main = $('main');
    if (!m || !main) return;
    const box = h('section', { class: 'wrap rating', id: 'rating', 'aria-labelledby': 'rating-h', hidden: true });
    main.append(box);
    const pick = {};
    const draw = (r) => {
      box.textContent = '';
      box.hidden = false;
      const msg = h('p', { class: 'term-status', role: 'status', 'aria-live': 'polite' });
      const one = (n) => (r.count ? Number(n).toFixed(1) : '–');
      box.append(
        h('h2', { class: 'section-title', id: 'rating-h' }, '평점'),
        h('p', { class: 'section-sub' }, `${r.term} 참여자가 이 페이지에 주는 점수입니다. 항목마다 1~10점, 한 사람이 한 번 줄 수 있고 다시 보내면 고쳐집니다.`),
        h('dl', { class: 'rating-sum' },
          r.items.map((it) => h('div', {}, h('dt', {}, `${it.label} 평균`), h('dd', {}, one(r.avg[it.key])))),
          h('div', { class: 'total' }, h('dt', {}, '합계 (30점 만점)'), h('dd', {}, one(r.total))),
          h('div', {}, h('dt', {}, '받은 점수 모두 더한 값'), h('dd', {}, r.count ? String(r.points) : '–')),
          h('div', {}, h('dt', {}, '평가한 사람'), h('dd', {}, `${r.count}명`))));
      if (!r.canRate) { box.append(h('p', { class: 'rating-why' }, r.why, me.name ? null : h('a', { href: '/login' }, ' 로그인'))); return; }
      for (const it of r.items) if (pick[it.key] == null && r.mine) pick[it.key] = r.mine[it.key];
      const btn = h('button', { type: 'button', class: 'btn primary' }, r.mine ? '점수 고쳐 보내기' : '점수 보내기');
      const rows = r.items.map((it) => {
        const group = h('div', { class: 'rating-scale', role: 'radiogroup', 'aria-label': `${it.label} 점수 (1~10)` });
        for (let n = 1; n <= 10; n++) {
          group.append(h('button', { type: 'button', role: 'radio', 'aria-checked': pick[it.key] === n ? 'true' : 'false', onclick: () => {
            pick[it.key] = n;
            for (const b of group.children) b.setAttribute('aria-checked', b.textContent === String(n) ? 'true' : 'false');
          } }, String(n)));
        }
        return h('div', { class: 'rating-row' }, h('span', { class: 'rating-label' }, it.label), group);
      });
      btn.addEventListener('click', async () => {
        const miss = r.items.find((it) => pick[it.key] == null);
        if (miss) { msg.textContent = `${miss.label} 점수를 골라 주세요.`; msg.classList.add('bad'); return; }
        btn.disabled = true;
        msg.classList.remove('bad');
        msg.textContent = '저장하는 중…';
        try {
          const saved = await api('/api/rating', { method: 'POST', body: { person: m[1], ...pick } });
          draw({ ...r, ...saved });
          $('#rating .term-status').textContent = '점수를 보냈습니다. 합계에 반영됐어요.';
        } catch (e) { msg.textContent = e.message; msg.classList.add('bad'); btn.disabled = false; }
      });
      box.append(h('div', { class: 'rating-form' }, h('h3', {}, r.mine ? '내가 준 점수' : `${r.name}님 페이지에 점수 주기`), rows, h('div', { class: 'term-actions' }, btn), msg));
    };
    api(`/api/rating?person=${m[1]}`).then((r) => { if (r.enabled) draw(r); else box.remove(); }).catch(() => box.remove());
  }

  function initConsole() {
    const m = location.pathname.match(/^\/people\/([a-z0-9-]+)\/?$/);
    const isShared = location.pathname === '/' || location.pathname === '/index.html'; // careworld-in (메인페이지)
    const main = $('main');
    if ((!m && !isShared) || !main) return;
    const slug = isShared ? 'careworld-in' : m[1];
    const isOwner = isShared ? !!me.name : me.slug === slug; // 공동 창은 로그인한 누구나
    const ready = !notReady();

    const term = h('pre', { class: 'term-out', 'aria-live': 'polite', tabindex: '0', 'aria-label': '진행 상황 터미널' });
    const status = h('p', { class: 'term-status', role: 'status' });
    const input = h('textarea', {
      class: 'term-input', rows: '4', maxlength: '1500',
      placeholder: !isOwner ? '' : isShared ? '예) careworld-in에 이번 주 모임 소식을 넣어줘' : '예) 내 페이지에 유바람님이 좋아하는 노래 목록을 만들어줘',
      'aria-label': '프롬프트', disabled: !isOwner,
    });
    const sendBtn = h('button', { type: 'button', class: 'btn primary', disabled: !isOwner }, '프롬프트 보냄');
    const runBtn = h('button', { type: 'button', class: 'btn ghost', disabled: !isOwner }, '프롬프트 실행');

    let note;
    if (isShared && isOwner) note = 'careworld-in은 모두가 함께 쓰는 공동 공간입니다. 로그인한 누구나 여기서 careworld-in(메인페이지)을 고치는 프롬프트를 보낼 수 있습니다. [프롬프트 보냄]을 누르면 sahm.txt에 저장되어 매시 14분 예약 실행 때 처리되고, [프롬프트 실행]을 누르면 지금 바로 실행합니다.';
    else if (isShared) note = h('span', {}, 'careworld-in은 모두가 함께 쓰는 공동 공간입니다. ', h('a', { href: '/login' }, '로그인'), '하면 여기서 careworld-in을 고치는 프롬프트를 보낼 수 있습니다.');
    else if (isOwner) note = '이 페이지는 내 공간입니다. 프롬프트로는 내 페이지만 바꿀 수 있고, careworld-in(메인페이지)은 그곳의 공동 프롬프트 창으로 요청합니다. [프롬프트 보냄]을 누르면 sahm.txt에 저장되어 매시 14분 예약 실행 때 처리되고, [프롬프트 실행]을 누르면 지금 바로 실행합니다.';
    else if (me.name) note = `${me.name}님으로 로그인되어 있습니다. 이 페이지는 누구나 들어와서 둘러보고 기능을 써 볼 수 있지만, 페이지를 바꾸는 프롬프트는 이 페이지 주인만 보낼 수 있어요. 내 페이지는 위쪽 '${me.name}님' 메뉴로 갈 수 있고, 아래 터미널에서 이 페이지의 진행 상황은 볼 수 있습니다.`;
    else note = h('span', {}, '이 페이지는 누구나 들어와서 둘러보고 써 볼 수 있습니다. ', h('a', { href: '/login' }, '로그인'), '하면 내 페이지에서 프롬프트를 보내고 실행할 수 있습니다(페이지 바꾸기는 주인만). 아래 터미널에서 진행 상황은 누구나 볼 수 있습니다.');

    const box = h('section', { class: 'wrap term', 'aria-labelledby': 'term-title' },
      h('h2', { id: 'term-title' }, isShared ? 'careworld-in 공동 프롬프트 창 · 터미널' : '프롬프트 창 · 터미널'),
      h('p', { class: 'term-note' }, note),
      h('div', { class: 'term-form' }, input, h('div', { class: 'term-actions' }, sendBtn, runBtn)),
      status,
      h('div', { class: 'term-window' },
        h('div', { class: 'term-bar' }, h('span'), h('span'), h('span'), h('b', {}, `sahmyook — ${slug}`)),
        term),
    );
    if (!ready) box.querySelector('.term-note').after(readyNote());
    main.append(box);
    if (!isShared && !isOwner) { // 다른 사람 페이지: 둘러보기 안내 (careworld-in 프롬프트 Cmxjtab0e)
      const link = $(`.people-nav a[href="/people/${slug}"]`);
      const owner = link ? link.textContent.trim() : '이 페이지 주인';
      const who = link ? `${owner}님` : owner;
      main.prepend(h('div', { class: 'wrap' }, h('p', { class: 'visit-note', role: 'note' },
        h('b', {}, `👀 ${who}의 페이지를 둘러보는 중입니다.`),
        ` 누구나 들어와서 이 페이지의 기능을 써 볼 수 있어요. 페이지를 바꾸는 프롬프트는 ${who}만 보낼 수 있습니다.`,
        me.name ? h('span', {}, ' 내 페이지: ', h('a', { href: `/people/${me.slug}` }, `${me.name}님 페이지 →`)) : h('span', {}, ' ', h('a', { href: '/login' }, '로그인')))));
    }
    if (!isShared && me.isAdmin && me.slug === slug) main.append(signupBox(), pinResetBox());

    const say = (t, bad) => { status.textContent = t; status.classList.toggle('bad', !!bad); };
    const nextRun = () => { // 예약 실행 시각(매시 14분)을 한국시간으로 표시
      const d = new Date();
      const n = new Date(d);
      n.setUTCMinutes(14, 0, 0);
      if (n <= d) n.setUTCHours(n.getUTCHours() + 1);
      return `${String((n.getUTCHours() + 9) % 24).padStart(2, '0')}:14`;
    };

    let timer = null;
    let lastRunAt = 0;
    async function refresh() {
      try {
        const log = await api(`/api/log?person=${slug}`);
        const lines = [`$ sahmyook terminal · ${isShared ? 'careworld-in 공동 공간' : `${log.person.name} 페이지`}`, `  다음 예약 실행: ${nextRun()} (매시 14분)`, ''];
        const mine = isShared ? log.runs : log.runs.filter((r) => r.by === log.person.name);
        for (const r of mine.slice(0, 3)) {
          lines.push(`▶ ${r.at} 실행 요청 (${r.by})`);
          if (r.sessionUrl) lines.push(`  ↳ 실행 세션: ${r.sessionUrl}`);
        }
        if (mine.length) lines.push('');
        if (!log.prompts.length) lines.push('  아직 보낸 프롬프트가 없습니다.');
        for (const p of log.prompts.slice(-15)) {
          lines.push(isShared ? `> ${p.at}  [${p.by}] ${p.text}` : `> ${p.at}  ${p.text}`);
          if (!p.result) lines.push('  … 대기 중 — 다음 실행 때 처리됩니다');
          else if (p.result.status === 'running') lines.push(`  ⟳ 처리 중 (${p.result.at}) ${p.result.note}`);
          else if (p.result.status === 'done') lines.push(`  ✓ 완료 (${p.result.at}) ${p.result.note}`);
          else lines.push(`  ✗ 반영 안 함 (${p.result.at}) ${p.result.note}`);
          lines.push('');
        }
        term.textContent = '';
        for (const l of lines) {
          const url = l.match(/https:\/\/\S+/);
          if (url) {
            const [a, b] = l.split(url[0]);
            term.append(a, h('a', { href: url[0], target: '_blank', rel: 'noopener' }, url[0]), b, '\n');
          } else term.append(l + '\n');
        }
        term.scrollTop = term.scrollHeight;
        const pending = log.prompts.some((p) => !p.result || p.result.status === 'running');
        clearTimeout(timer);
        timer = setTimeout(refresh, pending && Date.now() - lastRunAt < 20 * 60e3 ? 5000 : 20000);
      } catch (e) {
        term.textContent = `터미널을 불러오지 못했습니다: ${e.message}`;
        clearTimeout(timer);
        timer = setTimeout(refresh, 30000);
      }
    }

    sendBtn.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text) { say('프롬프트 내용을 적어 주세요.', true); input.focus(); return; }
      sendBtn.disabled = true;
      say('sahm.txt에 저장하는 중…');
      try {
        await api('/api/prompt', { method: 'POST', body: { person: slug, text } });
        input.value = '';
        say(`저장했습니다. ${nextRun()} 예약 실행 때 처리되며, 지금 바로 하려면 [프롬프트 실행]을 누르세요.`);
        refresh();
      } catch (e) { say(e.message, true); }
      sendBtn.disabled = false;
    });

    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      say('실행을 요청하는 중…');
      try {
        await api('/api/run', { method: 'POST' });
        lastRunAt = Date.now();
        say('실행을 시작했습니다. 처리 결과는 몇 분 안에 터미널에 표시됩니다.');
        refresh();
      } catch (e) { say(e.message, true); }
      runBtn.disabled = false;
    });

    refresh();
  }

  (async () => {
    try { me = await api('/api/me'); } catch { me = { name: null }; }
    renderNav();
    initLogin().catch((e) => { const m = $('#login-msg'); if (m) m.textContent = e.message; });
    initRating();
    initConsole();
  })();
})();
