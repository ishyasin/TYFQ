const db = supabase.createClient('https://jzqzzczmuvynqaajyemx.supabase.co','sb_publishable_om65ozpJGZBaPrL8hTmTdA_1fJyWa9F');
const $=id=>document.getElementById(id); const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function run(p){const r=await p;if(r.error)throw Error(r.error.message);return r.data} async function act(fn){try{await fn();$('error').textContent=''}catch(e){$('error').textContent=e.message}}
const cols='id,phase,question,deadline,remaining,round_name,number';
async function state(){return run(db.from('quiz_state').select(cols).eq('id',1).single())} async function update(v){return run(db.from('quiz_state').update(v).eq('id',1))} async function players(){return run(db.from('quiz_players').select('*').order('score',{ascending:false}))} async function answers(n){return run(db.from('quiz_answers').select('*').eq('number',n))}
function watch(fn){let busy=false;const refresh=async()=>{if(busy)return;busy=true;try{await fn()}catch(e){$('error').textContent=e.message}finally{busy=false}};db.channel('quiz-'+location.pathname).on('postgres_changes',{event:'*',schema:'public',table:'quiz_state'},refresh).on('postgres_changes',{event:'*',schema:'public',table:'quiz_players'},refresh).on('postgres_changes',{event:'*',schema:'public',table:'quiz_answers'},refresh).subscribe();setInterval(refresh,1500);refresh()}
// Server clock: devices with a wrong clock still show the same countdown
let skew=0;const now=()=>Date.now()+skew;const secondsLeft=s=>Math.max(0,Math.ceil((Date.parse(s.deadline)-now())/1000));
async function syncClock(){try{const t=Date.now(),n=await run(db.rpc('quiz_now'));skew=Date.parse(n)-(t+Date.now())/2}catch(e){skew=0}}
// Joint places: equal scores share a position
const places=p=>p.map(x=>1+p.filter(y=>y.score>x.score).length);
// The QR code carries the passcode only on a screen where the quiz master is signed in
async function joinCode(){try{const {data}=await db.auth.getSession();return data.session?await run(db.rpc('quiz_join_code')):null}catch(e){return null}}
const joinLink=code=>(window.QUIZ_PLAY_URL||new URL('play.html',location.href).href)+(code?'#'+encodeURIComponent(code):'');
