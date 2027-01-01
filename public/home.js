// sahmyook v7.1 — 홈페이지: 공지사항 최신 글 3개, 학기별 사람 수
(() => {
  const $ = (id) => document.getElementById(id);
  const get = (u) => fetch(u, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
  const list = $('home-notices');
  if (list) get('/api/board?kind=notice').then(({ posts }) => {
    list.textContent = '';
    if (!posts.length) {
      const li = document.createElement('li');
      li.className = 'home-empty';
      li.textContent = '아직 올라온 공지가 없습니다.';
      list.append(li);
      return;
    }
    for (const p of posts.slice(0, 3)) {
      const li = document.createElement('li');
      const d = document.createElement('span');
      d.textContent = String(p.at || '').slice(0, 10);
      const a = document.createElement('a');
      a.href = `/notice#${p.id}`;
      a.textContent = p.title;
      li.append(d, a);
      list.append(li);
    }
  }).catch(() => { list.innerHTML = '<li class="home-empty">공지사항은 <a href="/notice">게시판</a>에서 볼 수 있습니다.</li>'; });

  get('/api/people').then(({ people }) => {
    const n = (t) => people.filter((p) => p.term === t).length;
    const a = n('2026-2'), b = n('2027-1');
    if (a) { $('home-count-2026-2').textContent = `학생 ${a}명`; $('home-fact-2026-2').textContent = `${a}명`; }
    if (b) { // 2027-1학기에 학생이 들어오면 '준비 중' 대신 사람 수
      $('home-count-2027-1').textContent = `학생 ${b}명`;
      $('home-count-2027-1').classList.add('ai');
      $('home-fact-2027-1').textContent = `${b}명`;
      $('home-text-2027-1').textContent = '2027년 1학기 학생들의 페이지입니다. 프롬프트로 각자의 페이지를 만들어 갑니다.';
    }
  }).catch(() => {});
})();
