// sahmyook v7.0 — 공지사항·문의사항 게시판 (/notice, /qna). 글은 저장소의 board.json 에 저장됨
(() => {
  const root = document.getElementById('board');
  if (!root) return;
  const kind = root.dataset.board;
  const formBox = document.getElementById('board-form');
  const list = document.getElementById('board-list');
  const msg = document.getElementById('board-msg');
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
  const api = async (url, body) => {
    const r = await fetch(url, {
      credentials: 'same-origin', method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `오류 (${r.status})`);
    return j;
  };
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); };
  let state = null;
  let formMade = false;

  const delBtn = (label, body) => h('button', { type: 'button', class: 'post-del', onclick: async (e) => {
    if (!confirm(`${label} 지울까요? 지우면 되돌릴 수 없습니다.`)) return;
    e.currentTarget.disabled = true;
    try { await api('/api/board/delete', { kind, ...body }); say('지웠습니다.'); await load(); } catch (err) { say(err.message, true); e.currentTarget.disabled = false; }
  } }, '지우기');
  const canDel = (x) => state.me && (state.isAdmin || x.by === state.me);

  function makeForm() {
    if (formMade) return;
    formMade = true;
    if (!state.canWrite) {
      formBox.append(kind === 'notice'
        ? h('p', { class: 'board-hint' }, `공지사항은 ${state.admin}님이 올립니다. 궁금한 점은 `, h('a', { href: '/qna' }, '문의사항'), '에 적어 주세요.')
        : h('p', { class: 'board-hint' }, '글을 쓰려면 먼저 ', h('a', { href: '/login' }, '로그인'), '해 주세요. 읽기는 누구나 할 수 있습니다.'));
      return;
    }
    const title = h('input', { type: 'text', class: 'term-input', maxlength: '80', placeholder: '제목', 'aria-label': '제목' });
    const body = h('textarea', { class: 'term-input', rows: '5', maxlength: '3000', placeholder: kind === 'notice' ? '공지 내용' : '궁금한 점이나 안 되는 점을 적어 주세요', 'aria-label': '내용' });
    const btn = h('button', { type: 'submit', class: 'btn primary' }, kind === 'notice' ? '공지 올리기' : '문의 올리기');
    formBox.append(h('form', { class: 'board-write', onsubmit: async (e) => {
      e.preventDefault();
      if (!title.value.trim()) { say('제목을 적어 주세요.', true); title.focus(); return; }
      if (!body.value.trim()) { say('내용을 적어 주세요.', true); body.focus(); return; }
      btn.disabled = true;
      say('저장하는 중…');
      try {
        await api('/api/board', { kind, title: title.value, body: body.value });
        title.value = body.value = '';
        say('올렸습니다.');
        await load();
      } catch (err) { say(err.message, true); }
      btn.disabled = false;
    } },
      h('h2', {}, kind === 'notice' ? '공지 쓰기' : '문의 쓰기'),
      h('p', { class: 'board-hint' }, `${state.me}님 이름으로 올라갑니다. 이 게시판은 누구나 읽을 수 있어요.`),
      title, body, h('div', { class: 'term-actions' }, btn)));
  }

  function replyForm(post) {
    const body = h('textarea', { class: 'term-input', rows: '2', maxlength: '2000', placeholder: '답글', 'aria-label': `${post.title} 답글` });
    const btn = h('button', { type: 'submit', class: 'btn ghost' }, '답글 달기');
    return h('form', { class: 'reply-write', onsubmit: async (e) => {
      e.preventDefault();
      if (!body.value.trim()) { body.focus(); return; }
      btn.disabled = true;
      say('답글을 저장하는 중…');
      try { await api('/api/board/reply', { kind, id: post.id, body: body.value }); say('답글을 달았습니다.'); await load(); }
      catch (err) { say(err.message, true); btn.disabled = false; }
    } }, body, h('div', { class: 'term-actions' }, btn));
  }

  function render() {
    list.textContent = '';
    if (!state.posts.length) {
      list.append(h('li', { class: 'empty-note' }, h('p', {}, kind === 'notice' ? '아직 올라온 공지가 없습니다.' : '아직 올라온 문의가 없습니다. 첫 글을 남겨 보세요.')));
      return;
    }
    for (const p of state.posts) {
      const replies = p.replies || [];
      list.append(h('li', { class: 'post', id: p.id }, h('article', {},
        h('h2', { class: 'post-title' }, p.title,
          kind === 'qna' ? h('span', { class: `post-badge${replies.length ? ' answered' : ''}` }, replies.length ? `답글 ${replies.length}` : '답글 기다리는 중') : null),
        h('p', { class: 'post-meta' }, `${p.by} · ${p.at}`, canDel(p) ? delBtn('이 글을', { id: p.id }) : null),
        h('div', { class: 'post-body' }, p.body),
        replies.length ? h('ul', { class: 'replies', 'aria-label': '답글' }, replies.map((r) => h('li', { class: `reply${r.by === state.admin ? ' by-admin' : ''}` },
          h('p', { class: 'post-meta' }, `↳ ${r.by} · ${r.at}`, canDel(r) ? delBtn('이 답글을', { id: p.id, replyId: r.id }) : null),
          h('div', { class: 'post-body' }, r.body)))) : null,
        state.canReply ? replyForm(p) : null)));
    }
  }

  async function load() {
    try {
      state = await api(`/api/board?kind=${kind}`);
      makeForm();
      render();
    } catch (err) { say(`게시판을 불러오지 못했습니다: ${err.message}`, true); }
  }
  load();
})();
