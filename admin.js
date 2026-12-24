/* Quiz master console: one page to run the live quiz, edit questions, see players and change settings.
   Uses db, $, esc, run, act, state, update, players, answers, watch, places, joinCode and joinLink from config.js. */
let qs = [], S = null, P = [], A = [], code = null, tab = 'live', busy = false, started = false;
let markKey = '', liveKey = '', bankKey = '', qrKey = null;
const KINDS = { mc: 'MCQ', photo: 'Guess the picture', text: 'Typed answer' };
const PHASES = { lobby: ['Waiting for players', 'wait'], ready: ['Question on the TV', 'wait'], answering: ['Answering now', 'on'], paused: ['Paused', 'wait'], locked: ['Answers locked', 'wait'], revealed: ['Answer revealed', 'on'], leaderboard: ['Leaderboard on the TV', 'on'], finished: ['Quiz finished', ''] };
const all = s => [...document.querySelectorAll(s)];
const inPlay = () => S && !['lobby', 'finished'].includes(S.phase);
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const fmt = n => Number(n || 0).toLocaleString('en-GB');
const current = () => S && S.number ? qs[S.number - 1] : null;
const letterOf = q => String(q.correct).trim().toUpperCase();
const answerText = q => q.kind === 'mc' ? letterOf(q) + ' — ' + (q.options[letterOf(q).charCodeAt(0) - 65] ?? '') : q.correct;

function toast(t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => $('toast').classList.remove('on'), 2600); }
function ask(title, text, yes, bad) {
  $('askTitle').textContent = title; $('askText').textContent = text; $('askYes').textContent = yes; $('askYes').className = 'btn' + (bad ? ' bad' : '');
  $('ask').returnValue = 'no'; $('ask').showModal();
  return new Promise(r => $('ask').addEventListener('close', () => r($('ask').returnValue === 'yes'), { once: true }));
}
// One action at a time, so a double tap can't skip a question
async function go(fn) {
  if (busy) return; busy = true; paintButtons();
  try { await fn(); $('error').textContent = ''; } catch (e) { $('error').textContent = e.message; }
  busy = false;
  try { await refresh(); } catch (e) { $('error').textContent = e.message; }
}

/* ---------- Sign in ---------- */
async function boot() {
  const { data } = await db.auth.getSession();
  if (!data.session || !await run(db.rpc('is_quiz_admin'))) { $('login').hidden = false; return; }
  $('login').hidden = true; $('app').hidden = false; $('topacts').hidden = false;
  if (started) return; started = true;
  await syncClock(); await loadQuestions(); await loadCode();
  showTab('live');
  watch(refresh); setInterval(paintClock, 250);
}
$('login').onsubmit = e => { e.preventDefault(); act(async () => {
  await run(db.auth.signInWithPassword({ email: $('email').value, password: $('password').value }));
  if (!await run(db.rpc('is_quiz_admin'))) { await db.auth.signOut(); throw Error('That account is not set up as the quiz master'); }
  $('password').value = ''; await boot();
}); };
$('signout').onclick = () => act(async () => { await db.auth.signOut(); location.reload(); });

/* ---------- Tabs ---------- */
function showTab(t) { tab = t; all('[data-tab]').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t)); all('[data-panel]').forEach(p => p.hidden = p.dataset.panel !== t); if (t === 'settings') paintCode(); }
all('[data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));

/* ---------- Data ---------- */
// The passcode is shown to the quiz master. If it can't be read, say why instead of "not set"
let codeProblem = '';
async function loadCode() { try { code = await run(db.rpc('quiz_join_code')); codeProblem = ''; } catch (e) { code = null; codeProblem = /find the function|schema cache/i.test(e.message) ? 'Can\'t read the passcode. Run the new setup.sql in Supabase, then reload this page.' : 'Can\'t read the passcode: ' + e.message; } }
async function loadQuestions() { qs = await run(db.from('quiz_questions').select('*').order('position').order('id')); bankKey = liveKey = ''; }
async function refresh() {
  await run(db.rpc('quiz_tick')); // moves the quiz on if the next stage is due
  const s = await state(), p = await players(), a = await answers(s.number);
  S = s; P = p; A = a; paint();
}

/* ---------- Running the quiz. The database moves it on by itself (quiz_tick in setup.sql); these are the quiz master's overrides ---------- */
// Applies only if the quiz is still at the stage on screen, so a late tap can't undo a stage that has moved on
const step = v => run(db.from('quiz_state').update(v).eq('id', 1).eq('phase', S.phase).eq('number', S.number));
const inSecs = n => new Date(now() + n * 1000).toISOString();
// Picture links last 12 hours, so they are made when the quiz starts
async function signPhotos() { for (const q of qs) if (q.photo) await run(db.from('quiz_questions').update({ photo_url: (await run(db.storage.from('quiz-media').createSignedUrl(q.photo, 43200))).signedUrl }).eq('id', q.id)); }
const start = async () => { await loadQuestions(); await signPhotos(); await run(db.rpc('quiz_next', { p_from: 0 })); };
const next = () => run(db.rpc('quiz_next', { p_from: S.number }));
const stopped = () => S.held || S.phase === 'paused';
const pause = () => S.phase === 'answering' ? step({ phase: 'paused', remaining: Math.max(1, secondsLeft(S)) }) : step({ held: true, next_at: null });
const resume = () => S.phase === 'paused' ? step({ phase: 'answering', deadline: inSecs(S.remaining) }) : step({ held: false, next_at: inSecs(S.phase === 'ready' ? 3 : 1) });
const extend = () => S.phase === 'answering' ? step({ deadline: new Date(Date.parse(S.deadline) + 10000).toISOString() }) : step({ remaining: S.remaining + 10 });
const lock = () => step({ phase: 'locked' });
const reopen = () => step({ phase: 'answering', marking: false, deadline: inSecs(10) });
const marks = () => Object.fromEntries(all('[data-player]').map(r => [r.dataset.player, r.dataset.right === '1' ? 1 : 0])); // one for each right answer

function plan() {
  const last = S.number >= qs.length, b = (label, fn, cls) => ({ label, fn, cls });
  const plus = b('+10 seconds', extend), lockNow = b('Lock answers now', lock), skip = b('Skip this question', next), on = b(last ? 'Final results now' : 'Next question now', next);
  const end = b('Finish the quiz', async () => { if (await ask('Finish the quiz now?', 'The TV will show the final results. You can\'t go back to the questions.', 'Finish')) await update({ phase: 'finished', next_at: null, held: false, marking: false }); });
  const extra = { ready: [plus, skip], answering: [plus, lockNow], paused: [plus, lockNow], revealed: [on], leaderboard: [on] }[S.phase] || [];
  if (S.phase === 'lobby') { const why = !code ? codeProblem || 'Set a joining passcode in Settings first.' : !qs.length ? 'Add your questions first.' : !P.length ? 'Waiting for the first player to scan in.' : 'It then runs by itself. No one can join once you start, so check everyone is in.';
    return { main: b('Start the quiz', start, 'go'), off: !code || !qs.length || !P.length, hint: why, more: [] }; }
  if (S.phase === 'finished') return { main: b('Set up a new game', async () => showTab('settings')), hint: 'The final results are on the TV.', more: [] };
  if (S.phase === 'locked') return S.marking ? { main: b('Save marks and carry on', () => run(db.rpc('quiz_mark', { q: S.number, marks: marks() })), 'go'), hint: 'The quiz is waiting for you. Check the answers marked Wrong.', more: A.length < P.length ? [b('Reopen for 10 seconds', reopen)] : [] } : { main: b('Marking…'), off: true, hint: '', more: [] };
  if (stopped()) return { main: b('Resume the quiz', resume, 'go'), hint: 'Paused. Nothing moves until you resume.', more: [...extra, end] };
  return { main: b('Pause', pause), hint: { ready: 'Read the question out. The timer starts by itself.', answering: 'Locks when time is up or everyone has answered.', revealed: 'The leaderboard is next.', leaderboard: last ? 'The final results are next.' : 'Question ' + (S.number + 1) + ' is next.' }[S.phase], more: extra };
}

/* ---------- Painting ---------- */
function paintButtons() {
  if (!S) return; const p = plan(), m = $('primary');
  m.textContent = p.main.label; m.className = 'btn big ' + (p.main.cls || ''); m.disabled = busy || !!p.off; m.onclick = () => go(p.main.fn); $('hint').textContent = p.hint;
  $('more').replaceChildren(...p.more.map(x => { const e = document.createElement('button'); e.className = 'btn ghost'; e.textContent = x.label; e.disabled = busy; e.onclick = () => go(x.fn); return e; }));
}
function paintClock() {
  if (!S) return; const n = S.phase === 'answering' ? secondsLeft(S) : S.phase === 'paused' ? S.remaining : nextIn(S);
  $('stTimeLabel').textContent = S.phase === 'ready' ? 'Timer starts in' : ['revealed', 'leaderboard'].includes(S.phase) ? 'Moves on in' : 'Time left';
  $('stTime').textContent = n === null ? '–' : n + ' s'; $('stTimeBox').className = S.phase === 'answering' && n <= 5 ? 'low' : '';
}
function paint() {
  const q = current(), [label, cls] = S.held ? ['Paused', 'wait'] : S.phase === 'locked' && S.marking ? ['Needs your marks', 'wait'] : PHASES[S.phase] || [S.phase, ''];
  $('phase').textContent = label; $('phase').className = 'badge ' + cls;
  $('stPlayers').textContent = P.length; $('stQuestion').textContent = S.number ? S.number + ' of ' + qs.length : qs.length + ' ready';
  $('stAnswers').textContent = S.number && S.phase !== 'ready' ? A.length + ' of ' + P.length : '–'; paintClock();
  const key = JSON.stringify([S, P, A.map(x => [x.player, x.points]), qs.length, code]);
  if (key !== liveKey) { liveKey = key; paintButtons(); paintNow(q); paintSide(); paintRoster(); }
  paintMarks(q); paintBank();
}
function paintNow(q) {
  if (S.phase === 'lobby') $('now').innerHTML = '<p class="lead">' + (P.length ? plural(P.length, 'player') + ' in: ' + P.map(x => esc(x.name)).join(', ') + '.' : 'Open the TV screen, then ask everyone to scan the QR code with their phone camera.') + '</p>';
  else if (S.phase === 'finished') { const top = P.filter(x => P.length && x.score === P[0].score); $('now').innerHTML = '<p class="qmeta">Winner' + (top.length > 1 ? 's' : '') + '</p><p class="q">' + (top.map(x => esc(x.name)).join(' and ') || 'No players') + '</p>'; }
  else if (q) $('now').innerHTML = '<p class="qmeta">' + esc(q.round_name) + ' · ' + KINDS[q.kind] + '</p><p class="q">' + esc(q.prompt) + '</p>' + (S.question && S.question.photo ? '<img alt="The full picture" src="' + esc(S.question.photo) + '">' : '') +
    '<p class="ans">' + esc(answerText(q)) + '<small>' + (S.phase === 'revealed' || S.phase === 'leaderboard' ? 'Shown on the TV.' : 'Only you can see this.') + (q.alternatives ? ' Also accept: ' + esc(q.alternatives) : '') + '</small></p>';
}
function paintSide() {
  const lobby = S.phase === 'lobby'; $('readyBox').hidden = $('qrBox').hidden = !lobby; $('boardBox').hidden = lobby;
  if (lobby) {
    const li = (ok, t, d) => '<li class="' + (ok ? 'ok' : '') + '">' + t + '<span>' + d + '</span></li>';
    $('checks').innerHTML = li(code, 'Joining passcode', code ? 'Set. Give it out in person' : esc(codeProblem) || 'Set one in Settings') + li(qs.length, 'Questions', qs.length ? plural(qs.length, 'question') + ' in ' + plural(new Set(qs.map(x => x.round_name)).size, 'round') : 'Add some in Questions') + li(P.length, 'Players', P.length ? plural(P.length, 'player') + ' joined' : 'No one has scanned in yet');
    const link = joinLink(); if (qrKey !== link) { qrKey = link; $('qr').replaceChildren(); new QRCode($('qr'), { text: link, width: 380, height: 380 }); }
    $('codeLive').innerHTML = code ? 'Passcode<strong>' + esc(code) + '</strong>' : '';
    $('qrNote').textContent = code ? 'Only you can see this. Players need it after scanning.' : 'Players also need a passcode.';
  } else {
    const pos = places(P); const got = Object.fromEntries(['revealed', 'leaderboard'].includes(S.phase) ? A.map(x => [x.player, x.points]) : []);
    $('board').innerHTML = P.map((x, i) => '<li class="p' + pos[i] + '"><b>' + pos[i] + '</b><span>' + esc(x.name) + '</span>' + (got[x.id] ? '<em>+' + fmt(got[x.id]) + '</em>' : '') + '<strong>' + fmt(x.score) + '</strong></li>').join('') || '<li><span>No players</span></li>';
  }
}
function paintRoster() {
  const pos = places(P);
  $('roster').innerHTML = P.map((x, i) => '<div class="prow"><span class="num">' + (S.phase === 'lobby' ? '' : pos[i]) + '</span><b>' + esc(x.name) + '</b><span class="num">' + fmt(x.score) + '</span><button class="mini del" data-remove="' + esc(x.id) + '">Remove</button></div>').join('') || '<div class="empty"><p>No one has joined yet. They will appear here as they scan in.</p></div>';
  all('[data-remove]').forEach(b => b.onclick = () => go(async () => { const x = P.find(y => y.id === b.dataset.remove);
    if (x && await ask('Remove ' + x.name + '?', 'Their answers and score go too. This can\'t be undone.', 'Remove', true)) await run(db.from('quiz_players').delete().eq('id', x.id)); }));
}

/* ---------- Marking ---------- */
// Marks are suggested by the database (quiz_norm in setup.sql); the quiz master always has the last word
function paintMarks(q) {
  const show = q && ['answering', 'paused', 'locked', 'revealed', 'leaderboard'].includes(S.phase); $('markBox').hidden = !show; if (!show) { markKey = ''; return; }
  const live = ['revealed', 'leaderboard'].includes(S.phase), edit = live || (S.phase === 'locked' && S.marking);
  const key = JSON.stringify([S.phase, S.number, S.marking, A.map(x => [x.player, x.answer, live ? x.points : 0]), P.map(x => x.id), q.correct, q.alternatives]); if (key === markKey) return; markKey = key;
  $('markNote').textContent = !edit ? 'Who has answered so far' : live ? 'Tap to change a mark. It saves straight away' : 'Marked for you. Change any you disagree with';
  $('marks').innerHTML = A.map(x => { const name = esc((P.find(y => y.id === x.player) || {}).name || 'Player'); if (!edit) return '<div class="ansrow"><b>' + name + '</b><span>Answered</span></div>';
    const v = x.points, opt = q.kind === 'mc' ? q.options[x.answer.charCodeAt(0) - 65] : null;
    return '<div class="ansrow" data-player="' + esc(x.player) + '" data-right="' + (v > 0 ? 1 : 0) + '"><b>' + name + '</b><span>' + esc(x.answer) + (opt ? ' — ' + esc(opt) : '') + '</span><span class="seg"><button class="y">Right</button><button class="n">Wrong</button></span></div>'; }).join('') +
    P.filter(p => !A.some(x => x.player === p.id)).map(p => '<div class="ansrow"><b>' + esc(p.name) + '</b><span class="none">' + (edit ? 'No answer' : 'Still thinking') + '</span></div>').join('');
  all('[data-player]').forEach(r => { const [y, n] = r.querySelectorAll('.seg button');
    const set = v => { r.dataset.right = v; y.setAttribute('aria-pressed', v === '1'); n.setAttribute('aria-pressed', v === '0'); }; set(r.dataset.right);
    const tap = v => { if (r.dataset.right === v) return; set(v); if (live) { const no = S.number, m = marks(); go(async () => { await run(db.rpc('score_quiz', { q: no, marks: m })); toast('Score updated'); }); } };
    y.onclick = () => tap('1'); n.onclick = () => tap('0'); });
}

/* ---------- Questions ---------- */
function paintBank() {
  const key = [inPlay(), S.number, qs.map(q => q.id)].join(); if (key === bankKey) return; bankKey = key;
  const playing = inPlay(); let round = null;
  $('qSummary').textContent = playing ? 'The quiz is running: you can edit questions and add new ones to the end, but not move or delete.' : plural(qs.length, 'question') + '. They are asked in this order.';
  $('bank').innerHTML = qs.map((q, i) => { const head = q.round_name !== round ? '<h2 class="round">' + esc(round = q.round_name) + '</h2>' : '';
    const detail = q.kind === 'mc' ? q.options.map((o, n) => n === letterOf(q).charCodeAt(0) - 65 ? '<b>' + esc(o) + '</b>' : esc(o)).join(' · ') : '<b>' + esc(q.correct) + '</b>' + (q.alternatives ? ' · also ' + esc(q.alternatives) : '');
    return head + '<article class="qcard' + (playing && i === S.number - 1 ? ' live' : '') + '"><span class="n">' + (i + 1) + '</span><div><p>' + esc(q.prompt) + '</p><small>' + detail + '</small><small>' + KINDS[q.kind] + (q.photo && q.kind !== 'photo' ? ' · with picture' : '') + (q.kind === 'photo' && !q.photo ? ' · <strong>picture missing</strong>' : '') + ' · ' + q.seconds + ' seconds</small></div><div class="acts"><button class="mini" aria-label="Move up" data-up="' + i + '"' + (playing || !i ? ' disabled' : '') + '>↑</button><button class="mini" aria-label="Move down" data-down="' + i + '"' + (playing || i === qs.length - 1 ? ' disabled' : '') + '>↓</button><button class="mini" data-edit="' + i + '">Edit</button><button class="mini del" data-del="' + i + '"' + (playing ? ' disabled' : '') + '>Delete</button></div></article>'; }).join('') || '<div class="empty"><p>No questions yet. Add one, or paste a list from Excel.</p></div>';
  const each = (k, fn) => all('[data-' + k + ']').forEach(b => b.onclick = () => fn(+b.dataset[k]));
  each('up', i => move(i, i - 1)); each('down', i => move(i, i + 1)); each('edit', i => openQuestion(qs[i]));
  each('del', i => go(async () => { if (await ask('Delete this question?', qs[i].prompt, 'Delete', true)) { await notPlaying(); await run(db.from('quiz_questions').delete().eq('id', qs[i].id)); await loadQuestions(); } }));
}
async function notPlaying() { const s = await state(); if (!['lobby', 'finished'].includes(s.phase)) throw Error('The quiz is running, so questions can\'t be moved or deleted'); }
const move = (a, b) => go(async () => { await notPlaying(); const list = [...qs]; list.splice(b, 0, list.splice(a, 1)[0]);
  for (const [i, q] of list.entries()) if (q.position !== i + 1) await run(db.from('quiz_questions').update({ position: i + 1 }).eq('id', q.id)); await loadQuestions(); });

let editing = null, photoPath = null, photoFile = null, objectUrl = null;
$('optBox').insertAdjacentHTML('beforeend', 'ABCD'.split('').map((l, i) => '<div class="opt"><input type="radio" name="right" value="' + l + '" aria-label="' + l + ' is correct"><b>' + l + '</b><input id="o' + i + '" aria-label="Option ' + l + '" maxlength="120"></div>').join(''));
const kind = () => document.querySelector('[name=kind]:checked').value;
function formKind() { const k = kind(); $('optBox').hidden = k !== 'mc'; $('ansBox').hidden = k === 'mc'; $('photoLbl').textContent = k === 'photo' ? 'Picture' : 'Picture (optional)'; $('zoomBox').hidden = k !== 'photo'; zoom(); }
function zoom() { $('zoomOut').textContent = $('fZoom').value + '%'; $('prevImg').style.transform = 'scale(' + (kind() === 'photo' ? $('fZoom').value / 100 : 1) + ')'; }
function preview(url) { $('photoPrev').hidden = !url; if (url) $('prevImg').src = url; zoom(); }
all('[name=kind]').forEach(r => r.onchange = formKind); $('fZoom').oninput = zoom;
function openQuestion(q) {
  editing = q || null; photoPath = q ? q.photo : null; photoFile = null; const lastQ = qs[qs.length - 1]; $('qForm').reset(); $('qMsg').textContent = '';
  const v = q || { kind: 'mc', round_name: lastQ ? lastQ.round_name : 'General knowledge', prompt: '', options: [], correct: '', alternatives: '', zoom: 400, seconds: 20 };
  $('qTitle').textContent = q ? 'Edit question ' + (qs.indexOf(q) + 1) : 'Add a question'; document.querySelector('[name=kind][value=' + v.kind + ']').checked = true;
  $('rounds').innerHTML = [...new Set(qs.map(x => x.round_name))].map(r => '<option value="' + esc(r) + '">').join('');
  $('fRound').value = v.round_name; $('fPrompt').value = v.prompt; for (let i = 0; i < 4; i++) $('o' + i).value = v.options[i] || '';
  if (v.kind === 'mc' && v.correct) { const r = document.querySelector('[name=right][value="' + letterOf(v) + '"]'); if (r) r.checked = true; }
  formKind(); $('fCorrect').value = v.kind === 'mc' ? '' : v.correct; $('fAlts').value = v.alternatives || ''; $('fZoom').value = v.kind === 'photo' ? v.zoom : 400; $('fSeconds').value = v.seconds;
  preview(null); if (photoPath) run(db.storage.from('quiz-media').createSignedUrl(photoPath, 3600)).then(r => { if (editing === q && !photoFile) preview(r.signedUrl); }).catch(() => {});
  $('qDialog').showModal();
}
$('add').onclick = () => openQuestion();
$('fPhoto').onchange = () => { const f = $('fPhoto').files[0]; if (!f) return; if (f.size > 5e6 || !f.type.startsWith('image/')) { $('qMsg').textContent = 'Choose a picture under 5 MB'; $('fPhoto').value = ''; return; } $('qMsg').textContent = ''; photoFile = f; URL.revokeObjectURL(objectUrl); preview(objectUrl = URL.createObjectURL(f)); };
$('photoOff').onclick = () => { photoFile = null; photoPath = null; $('fPhoto').value = ''; preview(null); };
function check(q) { // shared by the form and the Excel paste
  if (!q.round_name) return 'Enter the round'; if (!q.prompt) return 'Enter the question';
  if (q.kind === 'mc') { if (q.options.length !== 4 || q.options.some(o => !o)) return 'Fill in all four options'; if (!/^[ABCD]$/.test(q.correct)) return 'Select the correct option'; }
  else if (!q.correct) return 'Enter the correct answer';
  if (!(q.seconds >= 5 && q.seconds <= 120)) return 'Seconds must be between 5 and 120';
  return '';
}
const lastPos = () => qs.reduce((m, q) => Math.max(m, q.position), 0);
$('qForm').onsubmit = async e => {
  e.preventDefault(); const t = id => $(id).value.trim(), k = kind(), right = document.querySelector('[name=right]:checked');
  const q = { round_name: t('fRound'), kind: k, prompt: t('fPrompt'), options: k === 'mc' ? [0, 1, 2, 3].map(i => t('o' + i)) : [], correct: k === 'mc' ? (right ? right.value : '') : t('fCorrect'), alternatives: k === 'mc' ? '' : t('fAlts'), photo: photoPath, zoom: k === 'photo' ? +$('fZoom').value : 100, seconds: Math.round(+$('fSeconds').value) };
  const bad = check(q) || (k === 'photo' && !photoPath && !photoFile ? 'Choose the picture' : ''); $('qMsg').textContent = bad; if (bad) return;
  $('qSave').disabled = true;
  try {
    if (photoFile) { q.photo = crypto.randomUUID(); await run(db.storage.from('quiz-media').upload(q.photo, photoFile, { contentType: photoFile.type })); }
    await run(editing ? db.from('quiz_questions').update(q).eq('id', editing.id) : db.from('quiz_questions').insert({ ...q, position: lastPos() + 1 }));
    await loadQuestions(); if (inPlay() && q.photo) await signPhotos(); await refresh(); $('qDialog').close(); toast(editing ? 'Question saved' : 'Question added');
  } catch (err) { $('qMsg').textContent = err.message; }
  $('qSave').disabled = false;
};
all('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());

/* ---------- Paste from Excel ---------- */
const HEAD = ['Round', 'Type', 'Question', 'A', 'B', 'C', 'D', 'Answer', 'Also accept', 'Seconds'];
const SAMPLE = [HEAD, ['Christmas', 'MCQ', 'How many reindeer pull Santa\'s sleigh, counting Rudolph?', '7', '8', '9', '10', 'C', '', '20'], ['Christmas', 'Typed', 'Which country gives London its Trafalgar Square tree?', '', '', '', '', 'Norway', '', '30'], ['Christmas', 'Picture', 'Whose Christmas jumper is this?', '', '', '', '', 'Grandad', 'Grandpa, Granddad', '30']];
$('import').onclick = () => { $('iForm').reset(); $('iMsg').textContent = ''; $('iDialog').showModal(); };
$('copyHead').onclick = async () => { const t = SAMPLE.map(r => r.join('\t')).join('\n'); try { await navigator.clipboard.writeText(t); toast('Copied. Paste into cell A1 in Excel'); } catch (e) { $('iText').value = t; toast('Copy it from the box below'); } };
function cells(text) { // Excel copies as tab-separated text, quoting any cell that has a line break or quote in it
  const rows = [[]]; let cell = '', quoted = false; text = text.replace(/\r/g, '');
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"' && !cell) quoted = true; else if (c === '\t') { rows.at(-1).push(cell.trim()); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell.trim()); cell = ''; rows.push([]); } else cell += c; }
  rows.at(-1).push(cell.trim()); return rows.filter(r => r.some(Boolean));
}
function parseRows(text) {
  const types = { mcq: 'mc', 'multiple choice': 'mc', picture: 'photo', 'guess the picture': 'photo', typed: 'text', 'typed answer': 'text' }, problems = [], out = [];
  let rows = cells(text); if (rows[0] && rows[0][0].toLowerCase() === 'round') rows = rows.slice(1);
  rows.forEach((r, i) => { const k = types[(r[1] || '').toLowerCase()]; if (!k) { problems.push('Row ' + (i + 1) + ': Type must be MCQ, Picture or Typed'); return; }
    const q = { round_name: r[0], kind: k, prompt: r[2] || '', options: k === 'mc' ? [3, 4, 5, 6].map(n => r[n] || '') : [], correct: k === 'mc' ? (r[7] || '').toUpperCase() : r[7] || '', alternatives: k === 'mc' ? '' : r[8] || '', photo: null, zoom: k === 'photo' ? 400 : 100, seconds: Math.round(+(r[9] || 20)) };
    const bad = check(q); bad ? problems.push('Row ' + (i + 1) + ': ' + bad) : out.push({ ...q, position: lastPos() + out.length + 1 }); });
  if (!rows.length) problems.push('Paste at least one row'); if (problems.length) throw Error(problems.slice(0, 4).join('. ') + (problems.length > 4 ? '. And ' + (problems.length - 4) + ' more' : '')); return out;
}
$('iForm').onsubmit = async e => { e.preventDefault(); $('iMsg').textContent = '';
  try { const list = parseRows($('iText').value); await run(db.from('quiz_questions').insert(list)); await loadQuestions(); await refresh(); $('iDialog').close(); toast(plural(list.length, 'question') + ' added'); } catch (err) { $('iMsg').textContent = err.message; } };

/* ---------- Settings ---------- */
function paintCode() { $('codeNow').textContent = code || codeProblem || 'Not set'; }
$('codeForm').onsubmit = e => { e.preventDefault(); go(async () => { await run(db.rpc('set_quiz_code', { c: $('code').value })); $('code').value = ''; await loadCode(); paintCode(); toast('Passcode saved'); }); };
$('resetWord').oninput = () => $('resetBtn').disabled = $('resetWord').value.trim().toUpperCase() !== 'RESET';
$('resetForm').onsubmit = e => { e.preventDefault(); if ($('resetBtn').disabled) return; go(async () => { await run(db.rpc('reset_quiz')); $('resetWord').value = ''; $('resetBtn').disabled = true; await loadQuestions(); showTab('live'); toast('Ready for a new game. Everyone scans in again'); }); };

act(boot);
