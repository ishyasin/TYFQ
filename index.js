// TV screen: shows whatever stage the quiz is at, with the leaderboard alongside every question
let last='',shown=null;syncClock();
function tick(){const s=shown,c=$('clock');if(!s||!c)return;const n=nextIn(s);
  c.textContent=s.held?'Paused':s.phase==='ready'?'Get ready… '+n:s.phase==='answering'?secondsLeft(s)+' seconds':s.phase==='paused'?'Paused':s.phase==='locked'?(s.marking?'Checking the answers…':'Answers locked'):s.phase==='leaderboard'?'Next up in '+n:''}
setInterval(tick,250);
watch(async()=>{await run(db.rpc('quiz_tick'));const s=await state(),p=await players(),a=await answers(s.number),q=s.question||{};
  const key=JSON.stringify([s.phase,s.number,s.held,s.marking,q,p,a]);if(key!==last){last=key;let html='';const got=['revealed','leaderboard'].includes(s.phase)?a.filter(x=>x.points).map(x=>x.player):[];
    if(s.phase==='lobby')html='<h1>Scan to join</h1><div id="qr" style="background:white;padding:16px;width:fit-content;margin:auto"></div><h2>Enter your name and the passcode your quizmaster gives you</h2><div class="big">'+p.length+' players joined</div><div class="grid">'+p.map(x=>'<div class="tile">'+esc(x.name)+'</div>').join('')+'</div>';
    else if(s.phase==='finished')html='<h1>🏆 Final results</h1><div class="full">'+boardHtml(p)+'</div>';
    else if(s.phase==='leaderboard')html='<h1>Leaderboard</h1><div class="full">'+boardHtml(p,got)+'</div><div id="clock" class="big"></div>';
    else{html='<div class="tv"><div><div class="center">'+esc(s.round_name)+' · Question '+s.number+'</div><h1>'+esc(q.prompt)+'</h1>'+(q.photo?'<div class="photo"><img src="'+esc(q.photo)+'" style="transform:scale('+(s.phase==='revealed'?1:(q.zoom||100)/100)+')"></div>':'')+'<div class="grid">'+(q.options||[]).map((x,i)=>'<div class="tile">'+String.fromCharCode(65+i)+' · '+esc(x)+'</div>').join('')+'</div>'+(s.phase==='revealed'?'<h1 class="good">'+esc(q.reveal)+'</h1>':'<div id="clock" class="big"></div>');
      if(['locked','revealed'].includes(s.phase)&&a.length)html+='<div class="grid">'+a.map(x=>'<div class="tile '+(s.phase==='revealed'?(x.points?'good':'bad'):'')+'">'+esc(p.find(y=>y.id===x.player)?.name)+'<br>'+esc(x.answer)+'</div>').join('')+'</div>';
      html+='</div><aside><h2>Leaderboard</h2>'+boardHtml(p,got,null,12)+'</aside></div>'}
    $('main').innerHTML=html;document.body.classList.toggle('wide',!!document.querySelector('.tv'));if(s.phase==='lobby')new QRCode($('qr'),{text:joinLink(),width:260,height:260})}
  shown=s;tick()});
