const db = supabase.createClient('https://jzqzzczmuvynqaajyemx.supabase.co','sb_publishable_om65ozpJGZBaPrL8hTmTdA_1fJyWa9F');
const $=id=>document.getElementById(id); const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function run(p){const r=await p;if(r.error)throw Error(r.error.message);return r.data} async function act(fn){try{await fn();$('error').textContent=''}catch(e){$('error').textContent=e.message}}
const cols='id,phase,question,deadline,remaining,round_name,number,next_at,held,marking';
async function state(){return run(db.from('quiz_state').select(cols).eq('id',1).single())} async function update(v){return run(db.from('quiz_state').update(v).eq('id',1))} async function players(){return run(db.from('quiz_players').select('*').order('score',{ascending:false}))} async function answers(n){return run(db.from('quiz_answers').select('*').eq('number',n))}
function watch(fn){let busy=false;const refresh=async()=>{if(busy)return;busy=true;try{await fn()}catch(e){$('error').textContent=e.message}finally{busy=false}};db.channel('quiz-'+location.pathname).on('postgres_changes',{event:'*',schema:'public',table:'quiz_state'},refresh).on('postgres_changes',{event:'*',schema:'public',table:'quiz_players'},refresh).on('postgres_changes',{event:'*',schema:'public',table:'quiz_answers'},refresh).subscribe();setInterval(refresh,1500);refresh()}
// Server clock: devices with a wrong clock still show the same countdown
let skew=0;const now=()=>Date.now()+skew;const secondsLeft=s=>Math.max(0,Math.ceil((Date.parse(s.deadline)-now())/1000));
async function syncClock(){try{const t=Date.now(),n=await run(db.rpc('quiz_now'));skew=Date.parse(n)-(t+Date.now())/2}catch(e){skew=0}}
const nextIn=s=>s.next_at?Math.max(0,Math.ceil((Date.parse(s.next_at)-now())/1000)):null;
// Leaderboard used on the TV and phones at every stage. got: who has just scored; me: highlight this player
const boardHtml=(p,got=[],me,max=99)=>{const pos=places(p);return '<ol class="lb">'+p.map((x,i)=>i<max||x.id===me?'<li class="p'+pos[i]+(x.id===me?' me':'')+'"><b>'+pos[i]+'</b><span>'+esc(x.name)+'</span>'+(got.includes(x.id)?'<em>+1</em>':'')+'<strong>'+x.score+'</strong></li>':'').join('')+'</ol>'};
// Joint places: equal scores share a position
const places=p=>p.map(x=>1+p.filter(y=>y.score>x.score).length);
// The passcode is never put in the QR code or on the TV: the quiz master gives it out in person
const joinLink=()=>window.QUIZ_PLAY_URL||new URL('play.html',location.href).href;
