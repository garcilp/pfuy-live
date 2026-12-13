(function (root) {
  'use strict';
  const order = ['skill','placements','quality_wins','overperformance','consistency'];
  const legacyOrder = ['skill','placements','sof','quality_wins','overperformance','consistency'];
  const meta = {
    skill: { name:'Skill', hue:'#38bdf8', answer:'Who is strongest by match results?', answerEs:'¿Quién demuestra más nivel en sus partidas?', formula:'Skill uses binary set wins and losses with TrueSkill. Its displayed score is max(0, 200 × (μ − 3σ)); monthly rebalancing moves ratings toward their priors.', formulaEs:'Skill usa victorias y derrotas por set con TrueSkill. El puntaje mostrado es max(0, 200 × (μ − 3σ)); el reequilibrio mensual acerca las puntuaciones a sus valores iniciales.' },
    placements: { name:'Placements', hue:'#fb923c', answer:'Who places highest most often?', answerEs:'¿Quién suele terminar en los mejores puestos?', formula:'Each finish earns 1000 × 0.7^tier. The score sums each player’s best N events.', formulaEs:'Cada puesto otorga 1000 × 0.7^nivel. El puntaje suma los mejores N eventos de cada jugador.' },
    quality_wins: { name:'Quality Wins', hue:'#facc15', answer:'Who beats the strongest active opponents?', answerEs:'¿Quién vence a los rivales más fuertes?', formula:'Opponent pre-event conservative Skill is ranked among players eligible for Overall in the selected game and filters. Each win earns max(0, (p − 0.5) / 0.5)^1.8; at most two wins per opponent count. Score is 10 times the best K values.', formulaEs:'El Skill conservador previo del rival se ordena entre los jugadores elegibles para Overall en el juego y filtros seleccionados. Cada victoria otorga max(0, (p − 0.5) / 0.5)^1.8; cuentan como máximo dos victorias por rival. El puntaje es 10 veces la suma de los mejores K valores.' },
    overperformance: { name:'Overperformance', hue:'#f472b6', answer:'Who beats their expected finish?', answerEs:'¿Quién supera el puesto esperado?', formula:'Expected tier comes from pre-event Skill rank. Score is the sum of (expected tier − actual tier) divided by events + 3.', formulaEs:'El nivel esperado surge del puesto de Skill previo al evento. El puntaje suma (nivel esperado − nivel real) y lo divide por eventos + 3.' },
    consistency: { name:'Consistency', hue:'#a78bfa', answer:'Who usually meets their expected finish?', answerEs:'¿Quién suele alcanzar el puesto esperado?', formula:'On par if you finish at or better than the placement 80% of similarly seeded players reach. Score is 100 x (on-par events + 1.5) / (events + 3).', formulaEs:'Se considera acorde si terminas en un puesto igual o mejor que el alcanzado por el 80% de jugadores con una siembra similar. Puntaje: 100 x (eventos acordes + 1.5) / (eventos + 3).' }
  };
  const defaults = { ...root.RankingExplorerEngine.DEFAULT_WEIGHTS };
  const oldDefaults = { skill:40, placements:15, sof:15, quality_wins:20, overperformance:0, consistency:10 };
  const movementSystems = ['skill','quality_wins','consistency'];
  const state = { enabled:{skill:true,placements:true,quality_wins:true,consistency:true,overperformance:false}, weights:{...defaults}, bestN:8, minEntrants:4, qualityWinsK:10, minEvents:3, rebalance:true, configOpen:false, migrated:false, migratedSof:false, consistencyThresholds:null, guideTrueSkillNote:{en:'',es:''}, formulas:new Set(), expandedCards:new Set(), sort:'overall', asc:false, mobileCol:'overall', sheetOpen:false, visible:50, result:null, data:null, eventHistory:null, pendingDiagnostic:'', profiles:new Map(), movementResults:new Map(), lastFocusKey:null, lastFocusedElement:null };
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||!state.formulas.size)return;
    const formulaId=state.formulas.values().next().value;
    state.formulas.clear();
    if(state.data){render();document.querySelector(`[data-formula="${CSS.escape(formulaId)}"]`)?.focus({preventScroll:true});}
  });
  document.addEventListener('click',event=>{
    if(!state.formulas.size||event.target.closest('.explorer-formula,[data-formula]'))return;
    state.formulas.clear();
    if(state.data)render();
  });
  let movementWorker=null,movementRequestKey='',tableFitObserver=null,formulaPositionFrame=0;
  const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const tr = (en,es) => root.i18n?.getLang?.()==='es' ? es : en;
  const tagMap = () => state.data?.latestTags || {};
  function updateExplorerThemeContrast() {
    const value=getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    const rgb=value.match(/^#([\da-f]{3}|[\da-f]{6})$/i);
    let channels=null;
    if(rgb){const hex=rgb[1].length===3?rgb[1].split('').map(ch=>ch+ch).join(''):rgb[1];channels=[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)/255);}
    else {const match=value.match(/rgba?\(([^)]+)\)/i);if(match)channels=match[1].split(/[\s,\/]+/).filter(Boolean).slice(0,3).map(Number).map(n=>n/255);}
    const luminance=channels?.length===3?channels.map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0):0;
    document.documentElement.classList.toggle('explorer-light-theme',luminance>.42);
  }
  new MutationObserver(updateExplorerThemeContrast).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  updateExplorerThemeContrast();
  function formulaPanelMarkup(id){
    const m=meta[id];
    return `<h4>${tr('Formula','Fórmula')}</h4><p>${tr(m.formula,m.formulaEs)}</p><a class="explorer-guide-inline" href="#guide-${id}" data-guide-section-link="${id}">${tr('Read more in the guide','Más en la guía')}</a>${id==='consistency'&&!state.consistencyThresholds?.[state.data?.metadata?.gameSlug]?.table?`<p class="muted">${tr('This game has no frozen calibration table yet; the previous placement rule is used.','Este juego aún no tiene una tabla de calibración fija; se usa la regla de puestos anterior.')}</p>`:''}${id==='skill'&&!state.rebalance?`<p>${tr('Inactive players’ scores freeze.','Los puntajes de jugadores inactivos quedan congelados.')}</p>`:''}`;
  }
  function positionFormulaPortal(){
    const id=state.formulas.values().next().value;
    if(!id||window.matchMedia?.('(max-width: 700px)').matches)return;
    const panel=document.getElementById(`explorer-formula-${id}`);
    const button=document.querySelector(`[data-formula="${CSS.escape(id)}"]`);
    const card=button?.closest('.explorer-system-card');
    if(!panel||!card)return;
    const rect=card.getBoundingClientRect(),gap=8,pad=12;
    const below=window.innerHeight-rect.bottom-gap-pad;
    const flip=below<200;
    const available=Math.max(80,Math.min(280,flip?rect.top-gap-pad:below));
    panel.style.maxHeight=`${available}px`;
    panel.style.width=`${Math.min(rect.width,window.innerWidth-pad*2)}px`;
    panel.style.left=`${Math.max(pad,Math.min(rect.left,window.innerWidth-panel.offsetWidth-pad))}px`;
    panel.style.top='0px';
    const height=panel.getBoundingClientRect().height;
    const top=flip?rect.top-gap-height:rect.bottom+gap;
    panel.style.top=`${Math.max(pad,Math.min(top,window.innerHeight-height-pad))}px`;
  }
  function scheduleFormulaPosition(){
    if(formulaPositionFrame)return;
    formulaPositionFrame=requestAnimationFrame(()=>{formulaPositionFrame=0;positionFormulaPortal();});
  }
  window.addEventListener('resize',scheduleFormulaPosition,{passive:true});
  window.addEventListener('scroll',scheduleFormulaPosition,{passive:true,capture:true});
  function syncFormulaPortal(host){
    const current=document.querySelector('.explorer-formula-portal');
    const id=state.formulas.values().next().value;
    if(!id||window.matchMedia?.('(max-width: 700px)').matches){current?.remove();return;}
    const button=host.querySelector(`[data-formula="${CSS.escape(id)}"]`);
    if(!button){current?.remove();return;}
    const panel=current||document.createElement('div');
    panel.id=`explorer-formula-${id}`;
    panel.className='explorer-formula explorer-formula-portal';
    panel.setAttribute('role','region');
    panel.setAttribute('aria-label',tr('Formula','Fórmula'));
    panel.innerHTML=formulaPanelMarkup(id);
    if(!panel.isConnected)document.body.append(panel);
    positionFormulaPortal();
  }
  function urlState() {
    const p = new URLSearchParams(location.search);
    const sys = p.get('xs');
    state.migrated = p.get('mg') === 'g2';
    const oldSystems = (sys || '').split(',').filter(id=>legacyOrder.includes(id));
    const oldWeightsRaw = p.get('xw')?.split(',').map(Number);
    const staleNumericDefaults = ['xn','xm','xk','xe'].every(key=>p.get(key)==='1') && !p.has('xs') && !p.has('xw');
    let parsedWeights = { ...defaults };
    if (oldWeightsRaw?.length === legacyOrder.length && oldWeightsRaw.every(Number.isFinite)) legacyOrder.forEach((id,i)=>{ if (id !== 'sof') parsedWeights[id]=Math.max(0,oldWeightsRaw[i]); });
    else if (oldWeightsRaw?.length === order.length && oldWeightsRaw.every(Number.isFinite)) order.forEach((id,i)=>parsedWeights[id]=Math.max(0,oldWeightsRaw[i]));
    if (p.has('sof') && Number.isFinite(Number(p.get('sof')))) parsedWeights.sof=Math.max(0,Number(p.get('sof')));
    const legacySofWeight = Number(p.get('sof') ?? (oldWeightsRaw?.length===legacyOrder.length ? oldWeightsRaw[legacyOrder.indexOf('sof')] : (oldSystems.includes('sof') ? oldDefaults.sof : 0))) || 0;
    const legacyHasSof = oldSystems.includes('sof') || p.has('sof') || (oldWeightsRaw?.length===legacyOrder.length);
    state.migratedSof = legacyHasSof && legacySofWeight > 0;
    if(state.migratedSof&&!oldWeightsRaw)parsedWeights={...oldDefaults};
    const enabledNames = sys ? oldSystems.filter(id=>id!=='sof' && order.includes(id)) : order.filter(id=>defaults[id]>0);
    if (sys) for (const id of order) state.enabled[id] = enabledNames.includes(id);
    parsedWeights.sof=legacySofWeight;
    state.weights = Object.fromEntries(order.map(id=>[id,parsedWeights[id] ?? defaults[id] ?? 0]));
    if (state.migratedSof) {
      const migrated=root.RankingExplorerEngine.migrateRetiredSof([...enabledNames,'sof'],{...parsedWeights});
      state.weights=migrated.weights;
      state.enabled=Object.fromEntries(order.map(id=>[id,migrated.systems.includes(id)]));
    }
    if (!sys && !state.migrated) {
      try {
        const oldWeights = JSON.parse(localStorage.getItem('platfighters_pr_weights') || 'null');
        const oldActive = JSON.parse(localStorage.getItem('platfighters_pr_active') || 'null');
        const wasMigrated = localStorage.getItem('platfighters_pr_explorer_migrated') === '1';
        if (!wasMigrated && oldWeights && Object.prototype.hasOwnProperty.call(oldWeights, 'glicko2')) {
          state.weights = { skill:Number(oldWeights.glicko2)||0, placements:0, quality_wins:Number(oldWeights.quality_wins)||0, overperformance:0, consistency:Number(oldWeights.loss_quality)||0 };
          state.enabled = { skill:oldActive?.glicko2??true, placements:false, quality_wins:oldActive?.quality_wins??true, overperformance:false, consistency:oldActive?.loss_quality??true };
          const retiredWeight=Math.max(0,Number(oldWeights.sof)||0);
          if(retiredWeight>0){state.migratedSof=true;const enabled=order.filter(id=>state.enabled[id]),sum=enabled.reduce((n,id)=>n+Math.max(0,state.weights[id]||0),0);if(sum)enabled.forEach(id=>state.weights[id]=100*state.weights[id]/sum);}
          state.migrated = true;
          localStorage.setItem('platfighters_pr_explorer_migrated', '1');
        }
      } catch {}
    }
    state.bestN = staleNumericDefaults ? 8 : clamp(p.get('xn'),1,20,8);
    state.minEntrants = staleNumericDefaults ? 4 : clamp(p.get('xm'),1,32,4);
    state.qualityWinsK = staleNumericDefaults ? 10 : clamp(p.get('xk'),1,30,10);
    state.minEvents = staleNumericDefaults ? 3 : clamp(p.get('ev') ?? p.get('xe'),1,10,3); // migrate the retired xe key to ev
    state.rebalance=p.get('rb')!=='0';
    // Migrate stale Explorer configs already stored for the PR Creator.
    try {
      const saved=JSON.parse(sessionStorage.getItem('platfighters_explorer_config')||'null');
      if(saved?.systems?.includes('sof')) {
        const migrated=root.RankingExplorerEngine.migrateRetiredSof(saved.systems,saved.weights||{});
        if(migrated.migrated)state.migratedSof=true;
        saved.systems=migrated.systems;saved.weights=migrated.weights;sessionStorage.setItem('platfighters_explorer_config',JSON.stringify(saved));
      }
    } catch {}
    if (p.has('mg') || p.has('xe') || p.has('sof') || oldSystems.includes('sof') || oldWeightsRaw?.length===legacyOrder.length) {
      if(p.has('xe')&&state.minEvents!==3)p.set('ev',state.minEvents);
      p.delete('mg');p.delete('xe');p.delete('sof');
      if (sys) { const cleaned=oldSystems.filter(id=>id!=='sof'&&order.includes(id)); if(cleaned.length)p.set('xs',cleaned.join(','));else p.delete('xs'); }
      if(oldWeightsRaw?.length===legacyOrder.length)p.set('xw',order.map(id=>Math.round((state.weights[id]||0)*10)/10).join(','));
      const search=p.toString();
      history.replaceState({},'',location.pathname+(search?'?'+search:'')+location.hash);
    }
    normalize();
  }
  function clamp(v,min,max,fallback){if(v===null||v===undefined||(typeof v==='string'&&!v.trim()))return fallback;const n=Number(v);return Number.isFinite(n)?Math.max(min,Math.min(max,Math.round(n))):fallback;}
  function normalize() {
    const enabled=order.filter(id=>state.enabled[id]);
    if (!enabled.length) { state.enabled.skill=true; state.weights.skill=100; return; }
    const sum=enabled.reduce((n,id)=>n+Math.max(0,state.weights[id]||0),0);
    if (!sum) enabled.forEach(id=>state.weights[id]=100/enabled.length);
    else enabled.forEach(id=>state.weights[id]=100*Math.max(0,state.weights[id]||0)/sum);
    order.filter(id=>!state.enabled[id]).forEach(id=>state.weights[id]=0);
  }
  function saveUrl() {
    normalize(); const p=new URLSearchParams(location.search); p.set('section','systems');p.delete('system');
    const enabled=order.filter(id=>state.enabled[id]);
    const defaultEnabled=order.filter(id=>defaults[id]>0);
    if(enabled.join(',')!==defaultEnabled.join(','))p.set('xs',enabled.join(','));else p.delete('xs');
    const weightDiffers=order.some(id=>Math.abs(state.weights[id]-(defaults[id]??0))>.05);
    if(weightDiffers)p.set('xw',order.map(id=>Math.round(state.weights[id]*10)/10).join(','));else p.delete('xw');
    if(state.bestN!==8)p.set('xn',state.bestN);else p.delete('xn');
    if(state.minEntrants!==4)p.set('xm',state.minEntrants);else p.delete('xm');
    if(state.qualityWinsK!==10)p.set('xk',state.qualityWinsK);else p.delete('xk');
    if(state.minEvents!==3)p.set('ev',state.minEvents);else p.delete('ev');
    p.delete('xe');
    p.delete('sof');
    if(!state.rebalance)p.set('rb','0');else p.delete('rb');
    p.delete('mg');
    history.replaceState({},'',location.pathname+'?'+p.toString()+location.hash);
  }
  function equalize(ids) { const sum=ids.reduce((n,id)=>n+state.weights[id],0); if(sum) ids.forEach(id=>state.weights[id]=100*state.weights[id]/sum); else ids.forEach(id=>state.weights[id]=100/ids.length); }
  function adjustWeight(id,value) {
    const ids=order.filter(x=>state.enabled[x]), others=ids.filter(x=>x!==id);
    if(!others.length){state.weights[id]=100;return;}
    const next=Math.max(0,Math.min(100,Number(value)||0)); const prev=state.weights[id];
    state.weights[id]=next;
    const remaining=100-next, old=others.reduce((n,x)=>n+state.weights[x],0);
    if(old>0) others.forEach(x=>state.weights[x]=remaining*state.weights[x]/old); else others.forEach(x=>state.weights[x]=remaining/others.length);
    if(prev===100) equalize(ids);
  }
  function cohort() { return state.result?.eligible || 0; }
  function totalWeight() {return order.reduce((s,id)=>s+(state.enabled[id]?state.weights[id]:0),0);}
  function compute() {
    const minDate=document.querySelector('#start-date-input')?.value||'',maxDate=document.querySelector('#end-date-input')?.value||'';
    const opts={minEvents:state.minEvents,bestN:state.bestN,minEntrants:state.minEntrants,qualityWinsK:state.qualityWinsK,rebalance:state.rebalance,startDate:minDate,endDate:maxDate,consistencyThresholds:state.consistencyThresholds,explainPlayerIds:[diagnosticPlayer,diagnosticReference].filter(Boolean)};
    state.result=root.RankingExplorerEngine.calculate(state.data,opts);
    state.mainIcons=periodMainIcons(state.data,minDate,maxDate);
  }
  // Each player's stock icon is the character they played most in the selected dates (games
  // counted per event in the export), not their all-time main. Falls back to the profile icon.
  // Stock file names that differ from the character's slug, per game (see assets/renders/<game>/stocks).
  const STOCK_ALIASES={ultimate:{'simon-belmont':'simon','rob':'r-o-b','sheik-zelda':'sheik'},melee:{'sheik-zelda':'sheik'},'project-plus':{'sheik-zelda':'sheik'},'rivals-2':{'la-reina':'reina'}};
  function stockSlug(game,name){const slug=String(name||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');return STOCK_ALIASES[game]?.[slug]||slug;}
  function periodMainIcons(data,start,end){const game=data?.metadata?.gameSlug,totals=new Map(),icons=new Map();if(!game)return icons;for(const row of data.placements||[]){if(!row.character||/^(other|random)/i.test(row.character)||(start&&row.date<start)||(end&&row.date>end))continue;const pid=String(row.playerId);let byChar=totals.get(pid);if(!byChar)totals.set(pid,byChar=new Map());const cur=byChar.get(row.character)||{games:0,last:''};cur.games+=Number(row.characterGames)||1;if(String(row.date)>cur.last)cur.last=String(row.date);byChar.set(row.character,cur);}for(const [pid,byChar] of totals){const [name]=[...byChar].sort((a,b)=>b[1].games-a[1].games||b[1].last.localeCompare(a[1].last))[0];icons.set(pid,{name,src:`assets/renders/${game}/stocks/${stockSlug(game,name)}.webp`});}return icons;}
  function playerIcon(id){const period=state.mainIcons?.get(String(id)),fallback=state.profiles?.get(String(id))?.icon||'';return period?{src:period.src,fallback,name:period.name}:{src:fallback,fallback:'',name:''};}
  function rows() {
    const active=order.filter(id=>state.enabled[id]);
    const search=(document.querySelector('#player-search')?.value||'').trim().toLowerCase();
    // Shared with the event ranking-impact exporter, so both rank identically.
    const allRows=root.RankingExplorerEngine.leaderboard(state.result,state.weights,active).map(row=>({...row,tag:tagMap()[row.id]||`Player ${row.id}`}));
    const out=allRows.filter(p=>!search||p.tag.toLowerCase().includes(search));
    const only=active.length===1?active[0]:null, sort=state.sort;
    out.sort((a,b)=>{
      const av=sort==='player'?a.tag:sort==='overall'?a.overall:(only?a.scores[only].rawScore:a.scores[sort]?.rawScore??0);
      const bv=sort==='player'?b.tag:sort==='overall'?b.overall:(only?b.scores[only].rawScore:b.scores[sort]?.rawScore??0);
      const primary=typeof av==='string'?av.localeCompare(bv):av-bv;
      if(primary)return state.asc?primary:-primary;
      return (b.overall-a.overall)||(b.scores.skill.rawScore-a.scores.skill.rawScore)||a.tag.localeCompare(b.tag);
    });
    return out;
  }
  function overlapHint() {
    const systems=order.filter(id=>state.enabled[id]); if(systems.length<2)return '';
    const ids=Object.keys(state.result.systems.skill||{});
    const ranks=Object.fromEntries(systems.map(sys=>{
      const values=ids.map(id=>({id,value:state.result.systems[sys]?.[id]?.rawScore||0}));
      const sorted=[...values].sort((a,b)=>b.value-a.value), map=new Map();
      for(let i=0;i<sorted.length;){let j=i+1;while(j<sorted.length&&sorted[j].value===sorted[i].value)j++;for(let k=i;k<j;k++)map.set(sorted[k].id,(i+1+j)/2);i=j;}
      return [sys,map];
    }));
    const strong=[];
    for(let i=0;i<systems.length;i++)for(let j=i+1;j<systems.length;j++){
      const a=systems[i],b=systems[j], av=ids.map(id=>ranks[a].get(id)),bv=ids.map(id=>ranks[b].get(id));
      const ma=av.reduce((x,y)=>x+y,0)/av.length,mb=bv.reduce((x,y)=>x+y,0)/bv.length;
      const cov=av.reduce((s,x,k)=>s+(x-ma)*(bv[k]-mb),0),va=av.reduce((s,x)=>s+(x-ma)**2,0),vb=bv.reduce((s,x)=>s+(x-mb)**2,0);
      const r=va&&vb?cov/Math.sqrt(va*vb):0;if(r>=.85)strong.push({a,b,r});
    }
    if(!strong.length)return '';
    return `<aside class="explorer-overlap" role="status">${strong.map(pair=>`<span><b>${meta[pair.a].name}</b> ${tr('and','y')} <b>${meta[pair.b].name}</b> (r = ${pair.r.toFixed(2)})</span>`).join(' · ')} ${tr('are strongly correlated in this cohort.','tienen una correlación alta en este grupo.')}</aside>`;
  }
  function cellRank(rank){const cls=rank===1?'medal-1':rank===2?'medal-2':rank===3?'medal-3':'explorer-rank';return `<span class="rank-pill explorer-rank-pill ${cls}">#${Number.isInteger(rank)?rank:'–'}</span>`;}
  function playerRow(p,active,only){return `<tr data-player="${esc(p.id)}" role="button" tabindex="0" aria-label="${tr('Open diagnostic for ','Abrir diagnóstico de ')+esc(p.tag)}"${p.overallRank<=12?' class="rank-top-twelve"':''}><td>${cellRank(p.overallRank)}</td><td><span class="rank-player"><span class="rank-avatar">${esc(Array.from(p.tag)[0]||'?')}${(icon=>icon.src?`<img src="${esc(icon.src)}" alt=""${icon.name?` title="${esc(icon.name)}"`:''} loading="lazy" onload="this.classList.add('is-loaded')" ${icon.fallback?`data-fallback="${esc(icon.fallback)}" `:''}onerror="if(this.dataset.fallback){this.src=this.dataset.fallback;delete this.dataset.fallback;}else{this.remove()}">`:'')(playerIcon(p.id))}</span><b>${esc(p.tag)}</b></span></td>${only?'':`<td class="explorer-overall" data-col="overall">${p.overall.toFixed(1)}</td>`}${active.map(id=>`<td data-col="${id}"><span class="explorer-system-cell">${cellRank(p.scores[id].rank)}<span class="explorer-score">${['skill','placements'].includes(id)?String(Math.round(p.scores[id].rawScore)):Number(p.scores[id].rawScore).toFixed(1)}</span>${deltaMarkup(id,p.id)}</span></td>`).join('')}<td class="explorer-diagnostic"><button type="button" class="rank-open" data-diagnostic="${esc(p.id)}" aria-label="${tr('Diagnostic for ','Diagnóstico de ')+esc(p.tag)}">›</button></td></tr>`;}
  function deltaFor(system,playerId){return state.movementResults.get(system)?.changes?.get(String(playerId))||null;}
  function deltaMarkup(system,playerId){
    if(!movementSystems.includes(system))return `<span class="explorer-delta" aria-hidden="true"></span>`;
    const diff=deltaFor(system,playerId);
    if(!diff||diff.isNew)return `<span class="explorer-delta" data-system="${system}" aria-hidden="true"></span>`;
    if(diff.suppressed)return `<span class="explorer-delta" data-system="${system}" data-direction="suppressed" aria-label="${tr('delta unavailable','cambio no disponible')}" title="${tr('delta unavailable','cambio no disponible')}">–</span>`;
    const rank=Number(diff.rank)||0, direction=rank>0?'up':rank<0?'down':'flat';
    const label=direction==='flat'?tr('no change','sin cambios'):direction==='up'?tr(`up ${Math.abs(rank)}`,`subió ${Math.abs(rank)}`):tr(`down ${Math.abs(rank)}`,`bajó ${Math.abs(rank)}`);
    const symbol=direction==='up'?`▲${rank}`:direction==='down'?`▼${Math.abs(rank)}`:'–';
    return `<span class="explorer-delta" data-system="${system}" data-direction="${direction}" aria-label="${label}" title="${label}">${symbol}</span>`;
  }
  function stepper(label,value,key,min,max,accessibleLabel=label){
    const safe=clamp(value,min,max,min);
    const longLabel=accessibleLabel||label;
    return `<div class="explorer-stepper-field" aria-label="${longLabel}" title="${longLabel}">${label?`<span class="explorer-stepper-label">${label}</span>`:''}<div class="explorer-stepper" data-stepper="${key}" data-min="${min}" data-max="${max}"><button type="button" data-step="-1" aria-label="${tr('Decrease ','Disminuir ')+longLabel}">−</button><output class="mono" aria-live="polite">${safe}</output><button type="button" data-step="1" aria-label="${tr('Increase ','Aumentar ')+longLabel}">+</button></div></div>`;
  }
  function renderFilterExtras(){
    const filter=document.querySelector('#rank-min-events-control');
    if(filter)filter.innerHTML=`<span class="control-label mono">${tr('Min. events','Mín. eventos')}</span>${stepper('',state.minEvents,'minEvents',1,10,tr('Minimum events','Mínimo de eventos'))}`;
    const eligible=document.querySelector('#explorer-eligible');
    if(eligible)eligible.textContent=`${state.result?.eligible||0} ${tr('of','de')} ${state.result?.players||0} ${tr('players eligible · percentile scores computed on this cohort','jugadores elegibles · percentiles calculados en este grupo')}`;
    bindSteppers(filter);
  }
  function observeTableFit(host){
    tableFitObserver?.disconnect();
    const wrapper=host.querySelector('.explorer-table-scroll'),table=wrapper?.querySelector('table');
    if(!wrapper||!table)return;
    const update=()=>{
      const fits=table.scrollWidth<=wrapper.clientWidth+1;
      wrapper.classList.toggle('is-fit',fits);
      wrapper.classList.toggle('is-overflowing',!fits);
      const moreRight=!fits&&wrapper.scrollLeft+wrapper.clientWidth<wrapper.scrollWidth-1;
      wrapper.classList.toggle('has-more-right',moreRight);
      wrapper.parentElement?.classList.toggle('has-more-right',moreRight);
      wrapper.classList.toggle('is-scrolled',wrapper.scrollLeft>0);
    };
    update();
    if('ResizeObserver'in window){
      tableFitObserver=new ResizeObserver(update);
      tableFitObserver.observe(wrapper);tableFitObserver.observe(table);
    }
  }
  function bindSteppers(container){
    container?.querySelectorAll('.explorer-stepper button[data-step]').forEach(button=>button.addEventListener('click',()=>{
      const control=button.closest('[data-stepper]'),key=control?.dataset.stepper;
      if(!key)return;
      state[key]=clamp(Number(state[key])+Number(button.dataset.step),Number(control.dataset.min),Number(control.dataset.max),state[key]);
      render();
    }));
  }
  function controlKeyFor(el){
    if(!el||el===document.body||typeof el.closest!=='function')return null;
    for(const [selector,attribute,type] of [
      ['[data-formula]','data-formula','formula'],['[data-solo]','data-solo','solo'],['[data-enable]','data-enable','enable'],
      ['[data-weight]','data-weight','weight'],['[data-rebalance]','','rebalance'],['[data-preset]','data-preset','preset'],
      ['[data-sort]','data-sort','sort'],['[data-diagnostic]','data-diagnostic','diagnostic'],['tr[data-player]','data-player','player'],
      ['[data-card-details] summary','', 'details']
    ]){
      const match=el.closest(selector);
      if(match)return {type,id:attribute?match.getAttribute(attribute):match.closest('[data-card-details]')?.getAttribute('data-card-details')};
    }
    const step=el.closest('.explorer-stepper button[data-step]');
    if(step)return {type:'stepper',id:step.closest('[data-stepper]')?.dataset.stepper,step:step.dataset.step};
    return null;
  }
  function focusedControlKey(){return controlKeyFor(document.activeElement);}
  document.addEventListener('focusin',event=>{
    const key=controlKeyFor(event.target);
    if(key){state.lastFocusKey=key;if(event.target.closest('#rankings-content'))state.lastFocusedElement=event.target;}
    else if(!event.target.closest?.('#rankings-content'))state.lastFocusKey=null;
  });
  document.addEventListener('focus',event=>{if(event.target.closest?.('#rankings-content'))state.lastFocusedElement=event.target;},true);
  function restoreFocusedControl(key){
    if(!key)return;
    const selectors={formula:`[data-formula="${CSS.escape(key.id)}"]`,solo:`[data-solo="${CSS.escape(key.id)}"]`,enable:`[data-enable="${CSS.escape(key.id)}"]`,weight:`[data-weight="${CSS.escape(key.id)}"]`,rebalance:'[data-rebalance]',preset:`[data-preset="${CSS.escape(key.id)}"]`,sort:`[data-sort="${CSS.escape(key.id)}"]`,diagnostic:`[data-diagnostic="${CSS.escape(key.id)}"]`,player:`tr[data-player="${CSS.escape(key.id)}"]`,details:`[data-card-details="${CSS.escape(key.id)}"] summary`,stepper:`[data-stepper="${CSS.escape(key.id)}"] button[data-step="${CSS.escape(key.step)}"]`};
    document.querySelector(selectors[key.type])?.focus({preventScroll:true});
  }
  // Phones: filters, eligibility, the correlation note and the systems panel
  // live in a bottom sheet so the ranking is the first thing on screen.
  function explorerSheetParts(){
    const sheet=document.querySelector('.explorer-sheet');
    if(sheet)return sheet;
    const scrim=document.createElement('div');scrim.className='explorer-sheet-scrim';scrim.hidden=true;scrim.onclick=closeExplorerSheet;
    const el=document.createElement('div');el.className='explorer-sheet';el.hidden=true;el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-label',tr('Customize ranking','Personalizar ranking'));
    el.innerHTML=`<div class="explorer-sheet-handle" aria-hidden="true"></div><div class="explorer-sheet-head"><h2>${tr('Customize ranking','Personalizar ranking')}</h2><button type="button" data-close-explorer-sheet>${tr('Done','Listo')}</button></div><div class="explorer-sheet-body"></div>`;
    el.querySelector('[data-close-explorer-sheet]').onclick=closeExplorerSheet;
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&state.sheetOpen)closeExplorerSheet();});
    document.body.append(scrim,el);
    return el;
  }
  function fillExplorerSheet(host){
    const body=explorerSheetParts().querySelector('.explorer-sheet-body');
    const controls=document.querySelector('.ranking-controls-panel'),eligible=document.querySelector('#explorer-eligible');
    if(controls&&controls.parentElement!==body)body.append(controls);
    if(eligible&&eligible.parentElement!==body)body.append(eligible);
    body.querySelectorAll('.explorer-config,.explorer-overlap').forEach(el=>el.remove());
    const overlap=host?.querySelector('.explorer-overlap'),config=host?.querySelector('.explorer-config');
    if(overlap)body.append(overlap);
    if(config){config.open=true;state.configOpen=true;body.append(config);}
  }
  function openExplorerSheet(){
    const host=document.querySelector('#rankings-content');if(!host)return;
    state.sheetOpen=true;
    const sheet=explorerSheetParts();
    fillExplorerSheet(host);
    sheet.hidden=false;sheet.previousElementSibling.hidden=false;
    document.body.classList.add('mobile-scroll-locked');
    sheet.querySelector('[data-close-explorer-sheet]')?.focus({preventScroll:true});
  }
  function closeExplorerSheet(){
    const sheet=document.querySelector('.explorer-sheet');if(!sheet||!state.sheetOpen)return;
    state.sheetOpen=false;
    const status=document.querySelector('#ranking-status'),body=sheet.querySelector('.explorer-sheet-body');
    const controls=body.querySelector('.ranking-controls-panel'),eligible=body.querySelector('#explorer-eligible');
    if(status&&controls)status.before(controls);
    if(status&&eligible)status.before(eligible);
    sheet.hidden=true;sheet.previousElementSibling.hidden=true;
    document.body.classList.remove('mobile-scroll-locked');
    render();
    document.querySelector('.explorer-customize')?.focus({preventScroll:true});
  }
  function render() {
    const focusKey=focusedControlKey()||state.lastFocusKey;
    updateExplorerThemeContrast();
    compute(); saveUrl();
    const host=document.querySelector('#rankings-content'); if(!host)return;
    const active=order.filter(id=>state.enabled[id]), data=rows(), tableRows=data.slice(0,state.visible),mobileLayout=window.matchMedia?.('(max-width: 700px)').matches;
    renderFilterExtras();
    const gameName=document.querySelector('#game-filter')?.selectedOptions?.[0]?.textContent||'Rankings';
    const dateRange=[document.querySelector('#start-date-input')?.value,document.querySelector('#end-date-input')?.value].filter(Boolean).join(' – ')||tr('All time','Todo el período');
    const cards=order.map(id=>{
      const m=meta[id], enabled=state.enabled[id], hue=m.hue;
      const setting=id==='skill'?`<div class="explorer-rebalance"><span>${tr('Monthly rebalancing','Reequilibrio mensual')}</span><label class="explorer-toggle"><input type="checkbox" data-rebalance aria-label="${tr('Monthly rebalancing','Reequilibrio mensual')}" ${state.rebalance?'checked':''}><span aria-hidden="true"></span></label><b>${state.rebalance?'On':'Off'}</b></div>`:
        id==='placements'?`<div class="explorer-settings-pair">${stepper(tr('Best','Mejores'),state.bestN,'bestN',1,20,tr('Best events counted','Mejores eventos contados'))}${stepper(tr('Min','Mín.'),state.minEntrants,'minEntrants',1,32,tr('Minimum entrants','Mínimo de participantes'))}</div>`:
        id==='quality_wins'?stepper(tr('Wins','Victorias'),state.qualityWinsK,'qualityWinsK',1,30,tr('Wins counted','Victorias contadas')):
        id==='consistency'?`<span class="explorer-setting-readonly">${tr('Min. events','Mín. eventos')} <b>3</b></span>`:
        `<span class="explorer-setting-readonly">${enabled?tr('Expected finish by pre-event Skill','Puesto esperado según Skill previo'):tr('Enable to set a weight','Activa para asignar peso')}</span>`;
      const toggle=`<label class="explorer-toggle"><input type="checkbox" data-enable="${id}" aria-label="${tr('Enable ','Activar ')+m.name}" ${enabled?'checked':''}><span aria-hidden="true"></span></label>`;
      const formula=state.formulas.has(id);
      const description=`<p class="explorer-card-description">${tr(m.answer,m.answerEs)}</p>`;
      const slider=`<input class="explorer-slider" type="range" min="0" max="100" value="${state.weights[id]}" style="--slider-percent:${state.weights[id]}%" aria-label="${m.name} ${tr('weight','peso')}" ${enabled?'':'disabled'} data-weight="${id}">`;
      const actions=`<div class="explorer-card-actions"><button type="button" class="quiet-button" data-formula="${id}" aria-expanded="${formula}" aria-controls="explorer-formula-${id}">${formula?tr('Hide formula','Ocultar fórmula'):tr('Formula','Fórmula')}</button><button type="button" class="quiet-button" data-solo="${id}">${tr('Solo','Solo')}</button></div>`;
      const formulaPanel=formula?`<div class="explorer-formula" id="explorer-formula-${id}" role="region" aria-label="${tr('Formula','Fórmula')}">${formulaPanelMarkup(id)}</div>`:'';
      const head=`<div class="explorer-card-head">${toggle}<h3>${m.name}</h3><b>${enabled?Math.round(state.weights[id]):0}%</b></div>`;
      const cardClass=`explorer-system-card ${enabled?'':'is-off'} ${formula?'formula-open':''}`;
      if(mobileLayout){
        const expanded=state.expandedCards.has(id);
        return `<article class="${cardClass}" style="--system-hue:${hue}">${head}${slider}<details class="explorer-card-details" data-card-details="${id}" ${expanded?'open':''}><summary aria-label="${expanded?tr('Hide details','Ocultar detalles'):tr('Show details','Mostrar detalles')}" aria-expanded="${expanded}"><span class="sr-only">${tr('Card details','Detalles de la tarjeta')}</span><span class="explorer-chevron" aria-hidden="true"></span></summary><div class="explorer-card-extra">${description}<div class="explorer-settings">${setting}</div>${actions}${formulaPanel}</div></details></article>`;
      }
      return `<article class="${cardClass}" style="--system-hue:${hue}">${head}${description}${slider}<div class="explorer-settings">${setting}</div>${actions}</article>`;
    }).join('');
    const presets=`<div class="explorer-presets"><button class="quiet-button" data-preset="default">${tr('Default','Predeterminado')}</button><button class="quiet-button" data-preset="skill">${tr('Skill only','Solo Skill')}</button><button class="quiet-button" data-preset="results">${tr('Results-focused','Enfocado en resultados')}</button><button class="quiet-button" data-preset="reset">${tr('Reset','Restablecer')}</button></div>`;
    const configHeader=`<summary class="explorer-config-summary"><span><span class="eyebrow mono">${tr('Ranking systems','Sistemas de ranking')}</span><span class="explorer-config-title">${tr('Choose systems & weights','Elegir sistemas y pesos')}</span></span><span class="explorer-config-chevron" aria-hidden="true"></span></summary>`;
    const header=`<div class="explorer-table-head"><div><span class="eyebrow mono">${tr('Live ranking · ','Ranking en vivo · ')}${active.length} ${tr('systems','sistemas')}</span><h2>${esc(gameName)} · ${esc(dateRange)}</h2></div><button class="create-ranking-btn" data-create-pr>${tr('Create PR from this ranking','Crear PR desde este ranking')}</button></div>`;
    const sysHeads=active.map(id=>`<th scope="col" data-col="${id}" style="--system-hue:${meta[id].hue}"><button data-sort="${id}">${meta[id].name}<i aria-hidden="true"></i></button></th>`).join('');
    const only=active.length===1;
    const mobileCols=[...(only?[]:['overall']),...active];
    if(!mobileCols.includes(state.mobileCol))state.mobileCol=mobileCols[0];
    const colPicker=`<div class="explorer-col-picker" role="group" aria-label="${tr('Column to show','Columna a mostrar')}">${mobileCols.map(id=>`<button type="button" data-mobile-col="${id}" aria-pressed="${state.mobileCol===id}"${id==='overall'?'':` style="--system-hue:${meta[id].hue}"`}>${id==='overall'?'Overall':meta[id].name}</button>`).join('')}</div>`;
    const body=tableRows.map(p=>playerRow(p,active,only)).join('');
    const guideTile=`<article class="explorer-guide-tile"><div class="explorer-guide-eyebrow mono">${tr('GUIDE','GUÍA')}</div><h3>${tr('How these rankings work','Cómo funcionan estos rankings')}</h3><p>${tr('Plain-language guide to each system, with a worked example.','Guía en lenguaje simple de cada sistema, con un ejemplo resuelto.')}</p><button type="button" aria-haspopup="dialog" data-open-ranking-guide>${tr('Open guide','Abrir guía')}</button></article>`;
    const config=`<details class="panel glass explorer-config" ${state.configOpen?'open':''}>${configHeader}<div class="explorer-config-body"><div class="explorer-config-head"><span class="eyebrow mono">${tr('Adjust systems and weights','Ajusta sistemas y pesos')}</span>${presets}</div><div class="explorer-weightbar" role="img" aria-label="${tr('System weights total 100 percent','Pesos de sistemas: 100 por ciento')}">${active.map(id=>`<span style="width:${state.weights[id]}%;background:${meta[id].hue}" title="${meta[id].name} ${Math.round(state.weights[id])}%"></span>`).join('')}</div><div class="explorer-weight-legend">${active.map(id=>`<span style="--system-hue:${meta[id].hue}"><i style="background:${meta[id].hue}"></i>${meta[id].name} ${Math.round(state.weights[id])}%</span>`).join('')}<strong>TOTAL ${Math.round(totalWeight())}%</strong></div><div class="explorer-card-grid">${cards}${guideTile}</div></div></details>`;
    const overlap=overlapHint();
    const tableCard=`<section class="panel glass explorer-ranking">${header}<p class="explorer-swipe-hint mono muted">${tr('swipe for systems →','desliza para ver sistemas →')}</p>${colPicker}<div class="explorer-table-frame"><div class="explorer-table-scroll"><table class="system-table" data-mobile-col="${state.mobileCol}"><thead><tr><th scope="col"><button data-sort="overall">${tr('Rank','Puesto')}</button></th><th scope="col"><button data-sort="player">${tr('Player','Jugador')}</button></th>${only?'':`<th scope="col" class="explorer-overall" data-col="overall"><button data-sort="overall">Overall</button></th>`}${sysHeads}<th scope="col" class="explorer-diagnostic"><span class="sr-only">${tr('Diagnostic','Diagnóstico')}</span></th></tr></thead><tbody>${body}</tbody></table></div></div><div class="infinite-scroll-sentinel mono muted">${tr('Showing ','Mostrando ')}${tableRows.length} ${tr('of ','de ')}${data.length}</div></section>`;
    const chevron='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    const mobileBar=`<div class="explorer-mobile-bar"><button type="button" data-open-explorer-sheet><span>${esc(gameName)}</span>${chevron}</button><button type="button" data-open-explorer-sheet><span>${esc(dateRange)}</span>${chevron}</button><button type="button" class="explorer-customize" data-open-explorer-sheet aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/></svg>${tr('Customize','Personalizar')}</button></div><p class="explorer-mobile-meta">${state.result?.eligible||0} ${tr('of','de')} ${state.result?.players||0} ${tr('players eligible','jugadores elegibles')} · ${active.length} ${tr('systems','sistemas')}</p>`;
    host.innerHTML=`<section class="explorer-workspace">${mobileBar}${config}${overlap}${tableCard}</section>`;
    root.RankingExplorerGuide?.update({minEvents:state.minEvents,N:state.bestN,M:state.minEntrants,K:state.qualityWinsK,weights:{skill:defaults.skill,placements:defaults.placements,qw:defaults.quality_wins,consistency:defaults.consistency},thresholds:state.consistencyThresholds,game:state.data?.metadata?.gameSlug||'',trueskillNote:state.guideTrueSkillNote});
    syncFormulaPortal(host);
    updatePresetLabels(host);
    observeTableFit(host);
    if(state.migrated||state.migratedSof)host.querySelector('.explorer-workspace')?.insertAdjacentHTML('afterbegin',`<div class="explorer-migration-note"><span>${state.migratedSof?tr('Strength of Field was retired. Its weight was redistributed.','Strength of Field fue retirado. Su peso se redistribuyó.'):tr('Migrated from Glicko-2: saved ranking weights now assign that share to Skill.','Migrado desde Glicko-2: los pesos guardados ahora asignan esa parte a Skill.')}</span><button type="button" data-dismiss-migration aria-label="${tr('Dismiss migration notice','Cerrar aviso de migración')}" title="${tr('Dismiss','Cerrar')}">×</button></div>`);
    bind(host, data.length);
    host.querySelectorAll('[data-open-explorer-sheet]').forEach(el=>el.onclick=openExplorerSheet);
    if(state.sheetOpen)fillExplorerSheet(host);
    restoreFocusedControl(focusKey);
    if(state.eventHistory){const ev=state.eventHistory.impact.event||{},name=ev.name||state.eventHistory.slug;host.querySelector('.explorer-workspace')?.insertAdjacentHTML('afterbegin',`<div class="explorer-migration-note" role="status"><span>${tr('Ranking as it stood right after ','Ranking tal como quedó después de ')}<b>${esc(name)}</b>${ev.date?` (${esc(ev.date)})`:''}. ${tr('Movement compares it with ','El movimiento lo compara con ')}${esc(state.eventHistory.impact.baseline?.name||'')}.</span></div>`);}
    requestMovement();
  }
  function bind(host, totalRows) {
    const config=host.querySelector('.explorer-config');
    config?.addEventListener('toggle',()=>{state.configOpen=config.open;});
    host.querySelectorAll('[data-enable]').forEach(el=>el.onchange=()=>{const id=el.dataset.enable;if(el.checked){const others=order.filter(x=>state.enabled[x]);const sum=others.reduce((n,x)=>n+state.weights[x],0);state.enabled[id]=true;state.weights[id]=10;if(others.length)others.forEach(x=>state.weights[x]=sum?90*state.weights[x]/sum:90/others.length);else state.weights[id]=100;}else{const removed=state.weights[id];state.enabled[id]=false;const peers=order.filter(x=>state.enabled[x]);if(peers.length){const sum=peers.reduce((n,x)=>n+state.weights[x],0);peers.forEach(x=>state.weights[x]+=sum?removed*state.weights[x]/sum:removed/peers.length);}state.weights[id]=0;}render();});
    host.querySelectorAll('[data-weight]').forEach(el=>el.onchange=()=>{adjustWeight(el.dataset.weight,el.value);render();});
    bindSteppers(host);
    host.querySelectorAll('[data-rebalance]').forEach(el=>el.onchange=()=>{state.rebalance=el.checked;render();});
    host.querySelectorAll('[data-formula]').forEach(el=>el.onclick=event=>{event.stopPropagation();const id=el.dataset.formula;if(state.formulas.has(id))state.formulas.clear();else{state.formulas.clear();state.formulas.add(id);}render();});
    host.querySelectorAll('[data-card-details]').forEach(details=>details.addEventListener('toggle',()=>{
      const id=details.dataset.cardDetails;
      if(window.matchMedia?.('(max-width: 700px)').matches){
        details.open?state.expandedCards.add(id):state.expandedCards.delete(id);
      }
      details.querySelector('summary')?.setAttribute('aria-label',details.open?tr('Hide details','Ocultar detalles'):tr('Show details','Mostrar detalles'));
      details.querySelector('summary')?.setAttribute('aria-expanded',String(details.open));
    }));
    host.querySelectorAll('[data-solo]').forEach(el=>el.onclick=()=>{const id=el.dataset.solo;order.forEach(x=>state.enabled[x]=x===id);state.weights=Object.fromEntries(order.map(x=>[x,x===id?100:0]));render();});
    host.querySelectorAll('[data-preset]').forEach(el=>el.onclick=()=>{const p=el.dataset.preset;state.enabled={skill:true,placements:true,quality_wins:true,consistency:true,overperformance:false};state.weights={...defaults};state.migrated=false;state.migratedSof=false;if(p==='skill'){state.enabled=Object.fromEntries(order.map(x=>[x,x==='skill']));state.weights=Object.fromEntries(order.map(x=>[x,x==='skill'?100:0]));}else if(p==='results')state.weights={skill:25,placements:35,quality_wins:30,consistency:10,overperformance:0};render();});
    host.querySelectorAll('[data-sort]').forEach(el=>el.onclick=()=>{const col=el.dataset.sort;state.asc=state.sort===col?!state.asc:false;state.sort=col;render();});
    host.querySelectorAll('[data-diagnostic]').forEach(el=>el.onclick=()=>openDiagnostic(el.dataset.diagnostic,el.closest('tr[data-player]')||el));
    host.querySelector('[data-dismiss-migration]')?.addEventListener('click',()=>{state.migrated=false;host.querySelector('.explorer-migration-note')?.remove();});
    bindPlayerRows(host);
    host.querySelectorAll('[data-mobile-col]').forEach(el=>{if(el.tagName!=='BUTTON')return;el.onclick=()=>{state.mobileCol=el.dataset.mobileCol;host.querySelector('.system-table')?.setAttribute('data-mobile-col',state.mobileCol);host.querySelectorAll('button[data-mobile-col]').forEach(b=>b.setAttribute('aria-pressed',String(b===el)));};});
    const tableScroller=host.querySelector('.explorer-table-scroll'),swipeHint=host.querySelector('.explorer-swipe-hint');
    tableScroller?.addEventListener('scroll',()=>{
      const moreRight=tableScroller.scrollLeft+tableScroller.clientWidth<tableScroller.scrollWidth-1;
      tableScroller.classList.toggle('has-more-right',moreRight);
      tableScroller.parentElement?.classList.toggle('has-more-right',moreRight);
      tableScroller.classList.toggle('is-scrolled',tableScroller.scrollLeft>0);
      // Fade the hint out in place: removing it shifted the whole table up mid-swipe.
      if(tableScroller.scrollLeft>0)swipeHint?.classList.add('is-dismissed');
    },{passive:true});
    host.querySelector('[data-create-pr]')?.addEventListener('click',()=>{const p=new URLSearchParams(location.search);p.set('fromExplorer','1');p.set('source','pr');try{sessionStorage.setItem('platfighters_pr_snapshot',JSON.stringify({game:{slug:document.querySelector('#game-filter')?.value||'ultimate'},players:rows().map(x=>({playerId:x.id,tag:x.tag,points:Math.round(x.overall*100)/100}))}));sessionStorage.setItem('platfighters_explorer_config',JSON.stringify({systems:order.filter(id=>state.enabled[id]),weights:state.weights,settings:{bestN:state.bestN,minEntrants:state.minEntrants,qualityWinsK:state.qualityWinsK,minEvents:state.minEvents,rebalance:state.rebalance},filters:{game:document.querySelector('#game-filter')?.value,start:document.querySelector('#start-date-input')?.value,end:document.querySelector('#end-date-input')?.value,player:document.querySelector('#player-search')?.value}}));}catch{}location.href=`ranking-creator.html?${p}`;});
    const sentinel=host.querySelector('.infinite-scroll-sentinel');
    if(sentinel&&state.visible<totalRows&&'IntersectionObserver'in window)new IntersectionObserver(entries=>{if(!entries.some(e=>e.isIntersecting))return;const activeElement=document.activeElement,rememberedElement=state.lastFocusedElement,focusKey=focusedControlKey()||state.lastFocusKey;const start=state.visible;state.visible=Math.min(state.visible+50,totalRows);const next=rows().slice(start,state.visible);const activeSystems=order.filter(id=>state.enabled[id]),onlySystem=activeSystems.length===1;const tbody=host.querySelector('.explorer-table-scroll tbody');tbody?.insertAdjacentHTML('beforeend',next.map(p=>playerRow(p,activeSystems,onlySystem)).join(''));bindPlayerRows(tbody);sentinel.textContent=`${tr('Showing ','Mostrando ')}${state.visible} ${tr('of ','de ')}${totalRows}`;state.movementResults.forEach((result,system)=>paintMovement(system,result));if(activeElement&&activeElement!==document.body&&activeElement.isConnected)activeElement.focus({preventScroll:true});else if(rememberedElement?.isConnected)rememberedElement.focus({preventScroll:true});else restoreFocusedControl(focusKey);},{rootMargin:'300px'}).observe(sentinel);
  }
  function bindPlayerRows(container){
    if(root.RankingExplorerDiagnostic?.bindPlayerRows){root.RankingExplorerDiagnostic.bindPlayerRows(container,openDiagnostic);return;}
    container?.querySelectorAll('tr[data-player]:not([data-keyboard-bound])').forEach(el=>{
      el.dataset.keyboardBound='true';
      el.addEventListener('click',event=>{if(!event.target.closest('button'))openDiagnostic(el.dataset.player);});
      el.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();openDiagnostic(el.dataset.player);}});
    });
  }
  function updateModeLabel(){
    const mode=document.querySelector('#mode-filter'),option=mode?.querySelector('option[value="historical"]');
    if(!option)return;
    const full=option.dataset.fullLabel||(option.dataset.fullLabel=option.textContent.trim());
    option.title=full;option.setAttribute('aria-label',full);
    option.textContent=window.matchMedia?.('(max-width: 420px)').matches?tr('Historical','Histórico'):full;
  }
  function updatePresetLabels(host){
    const button=host.querySelector('[data-preset="results"]');
    if(!button)return;
    const full=tr('Results-focused','Enfocado en resultados');
    button.title=full;button.setAttribute('aria-label',full);
    button.textContent=window.matchMedia?.('(max-width: 420px)').matches?tr('Results','Resultados'):full;
  }
  window.matchMedia?.('(max-width: 420px)').addEventListener?.('change',updateModeLabel);
  function paintMovement(system,result){
    const host=document.querySelector('#rankings-content');
    host?.querySelectorAll(`.explorer-delta[data-system="${system}"]`).forEach(slot=>{
      const diff=result.changes?.get?.(String(slot.closest('tr')?.dataset.player));
      slot.textContent='';slot.removeAttribute('aria-label');slot.removeAttribute('title');slot.removeAttribute('data-direction');slot.setAttribute('aria-hidden','true');
      if(!diff||diff.isNew)return;
      if(diff.suppressed){slot.textContent='–';slot.dataset.direction='suppressed';slot.setAttribute('aria-label',tr('delta unavailable','cambio no disponible'));slot.title=tr('delta unavailable','cambio no disponible');slot.removeAttribute('aria-hidden');return;}
      const rank=Number(diff.rank)||0,direction=rank>0?'up':rank<0?'down':'flat';
      const label=direction==='flat'?tr('no change','sin cambios'):direction==='up'?tr(`up ${Math.abs(rank)}`,`subió ${Math.abs(rank)}`):tr(`down ${Math.abs(rank)}`,`bajó ${Math.abs(rank)}`);
      slot.textContent=direction==='up'?`▲${rank}`:direction==='down'?`▼${Math.abs(rank)}`:'–';
      slot.dataset.direction=direction;slot.setAttribute('aria-label',label);slot.title=label;slot.removeAttribute('aria-hidden');
    });
  }
  function eventMovement(){
    // Event history: deltas come from the published impact rows, which were
    // computed with the Explorer defaults. Other settings get no deltas.
    const history=state.eventHistory;
    const defaultSettings=state.bestN===8&&state.minEntrants===4&&state.qualityWinsK===10&&state.minEvents===3&&state.rebalance&&!document.querySelector('#start-date-input')?.value&&!document.querySelector('#end-date-input')?.value;
    state.movementResults.clear();
    if(!defaultSettings)return;
    for(const system of movementSystems){
      const rows=history.impact.metrics?.[system];if(!rows)continue;
      const changes=new Map(Object.keys(state.result.systems[system]||{}).map(id=>[String(id),{rank:0}]));
      for(const [id,before,,after] of rows)if(after>0)changes.set(String(id),before>0?{rank:before-after}:{isNew:true});
      const result={baseline:history.impact.baseline,changes};
      state.movementResults.set(system,result);paintMovement(system,result);
    }
  }
  function requestMovement(){
    if(!state.data||!state.result)return;
    if(state.eventHistory){movementRequestKey='';movementWorker?.terminate();movementWorker=null;eventMovement();return;}
    if(!('Worker'in window))return;
    const game=document.querySelector('#game-filter')?.value||'ultimate';
    const mode=document.querySelector('#mode-filter')?.value||'historical';
    const start=document.querySelector('#start-date-input')?.value||'',end=document.querySelector('#end-date-input')?.value||'';
    const settings={minEvents:state.minEvents,bestN:state.bestN,minEntrants:state.minEntrants,qualityWinsK:state.qualityWinsK,rebalance:state.rebalance,startDate:start,endDate:end};
    const expectedBySystem=Object.fromEntries(movementSystems.map(system=>[system,Object.entries(state.result.systems[system]||{}).map(([id,row])=>[id,row.rawScore])]));
    const key=JSON.stringify({game,mode,start,end,settings,expectedBySystem});
    if(key===movementRequestKey)return;
    movementRequestKey=key;state.movementResults.clear();movementWorker?.terminate();
    try{movementWorker=new Worker('js/rankings-movement-worker.js');}
    catch{movementWorker=null;return;}
    const worker=movementWorker;
    worker.onmessage=({data})=>{
      if(movementWorker!==worker||movementRequestKey!==key||data.failed||!data.result)return;
      state.movementResults.set(data.system,data.result);paintMovement(data.system,data.result);
    };
    worker.onerror=()=>{if(movementWorker===worker){worker.terminate();movementWorker=null;}};
    movementSystems.forEach((system,index)=>{
      const expected=expectedBySystem[system];if(!expected.length)return;
      worker.postMessage({explorer:true,system,game,mode,start,end,settings,expected,gameData:index===0?state.data:undefined});
    });
  }
  async function load() {
    const game=document.querySelector('#game-filter')?.value||'ultimate';
    const [response,profiles,settings]=await Promise.all([fetch(`data/rankings/data/${encodeURIComponent(game)}.json`),fetch('data/profiles/index.json'),fetch('data/rankings/explorer-settings.json')]);
    if(!response.ok)throw new Error('Ranking data could not be loaded.');
    state.data=await response.json();
    // rankings.js resolves ?event= into the published impact block for this game.
    const history=root.getRankingEventHistory?.();
    state.eventHistory=history&&history.game===game?history:null;
    if(state.eventHistory){
      const included=new Set(state.eventHistory.impact.through.map(String));
      state.data={...state.data,sets:state.data.sets.filter(row=>included.has(String(row.eventId))),placements:state.data.placements.filter(row=>included.has(String(row.eventId)))};
    }
    const explorerSettings=settings.ok?await settings.json():{};
    state.consistencyThresholds=explorerSettings.consistencyThresholds||{};
    state.guideTrueSkillNote=explorerSettings.guideTrueSkillNote||{en:'',es:''};
    state.profiles=new Map((profiles.ok?await profiles.json():[]).map(p=>{const gameEntry=(p.games||[]).find(g=>g.slug===game||g.id===game);return [String(p.playerId),{...p,icon:gameEntry?.mostPlayedCharacterIcon||''}];}));state.visible=50;render();
    if(state.pendingDiagnostic){const player=state.pendingDiagnostic;state.pendingDiagnostic='';openDiagnostic(player);}
  }
  let diagnosticPlayer='';
  let diagnosticReference='';
  let diagnosticScrollSnapshot=null;
  document.querySelector('#diagnostic-modal')?.addEventListener('close',()=>{
    document.body.classList.remove('mobile-scroll-locked');
    const snapshot=diagnosticScrollSnapshot;diagnosticScrollSnapshot=null;
    window.RankingExplorerDiagnostic?.helpers?.restorePageScroll(snapshot,window);
  });
  try { diagnosticReference=String(sessionStorage.getItem('rankingExplorerReference')||''); } catch {}
  function ensureDiagnosticOpen() {
    const dialog=document.querySelector('#diagnostic-modal');
    if(!dialog)return null;
    if(!dialog.open){
      if(typeof dialog.showModal==='function')dialog.showModal();
      else dialog.setAttribute('open','');
    }
    return dialog;
  }
  function diagnosticLoading() {
    ensureDiagnosticOpen();
    const body=document.querySelector('#diag-body,.diag-body');
    if(body)body.innerHTML=`<section class="diag-card diag-loading-card" role="status">${tr('Calculating…','Calculando…')}</section>`;
  }
  function diagnosticError(error) {
    console.error('Ranking Explorer diagnostic failed to render',error);
    ensureDiagnosticOpen();
    const body=document.querySelector('#diag-body,.diag-body');
    if(body)body.innerHTML=`<section class="diag-card diag-error-card" role="alert"><h3>${tr('Diagnostic could not be opened','No se pudo abrir el diagnóstico')}</h3><p>${esc(error?.message||String(error))}</p></section>`;
  }
  function renderDiagnosticView(view='overview') {
    try {
      ensureDiagnosticOpen();
      const ids=[diagnosticPlayer,diagnosticReference].filter(Boolean);
      if(!state.result||ids.some(id=>!state.result.explains?.[id])){
        diagnosticLoading();
        compute();
      }
      if(ids.some(id=>!state.result?.explains?.[id]))throw new Error(tr('Player explanation is unavailable for the current ranking.','No hay una explicación disponible para el ranking actual.'));
      if(!root.RankingExplorerDiagnostic?.render)throw new Error(tr('Diagnostic UI did not load.','No se cargó la interfaz del diagnóstico.'));
      root.RankingExplorerDiagnostic.render({state,player:diagnosticPlayer,referenceId:diagnosticReference,view,rows:rows(),order,meta,tagMap:tagMap(),esc,tr,onReference:setDiagnosticReference});
    } catch(error) { diagnosticError(error); }
  }
  function setDiagnosticReference(playerId) {
    const next=String(playerId||'');
    if(next===diagnosticPlayer)return;
    diagnosticReference=next;
    try { if(next)sessionStorage.setItem('rankingExplorerReference',next);else sessionStorage.removeItem('rankingExplorerReference'); } catch {}
    diagnosticLoading();
    renderDiagnosticView(document.querySelector('#diag-tabs [aria-selected="true"]')?.id.replace('diag-tab-','')||'overview');
  }
  function openDiagnostic(playerId,opener) {
    if(!state.data){state.pendingDiagnostic=String(playerId);return;}
    const list=document.querySelector('#rankings-content .explorer-table-scroll'),row=opener?.closest?.('tr[data-player]')||opener||document.activeElement?.closest?.('tr[data-player]')||document.activeElement;
    diagnosticScrollSnapshot=window.RankingExplorerDiagnostic?.helpers?.capturePageScroll(window,list,row)||{x:window.scrollX||0,y:window.scrollY||0,list,listTop:list?.scrollTop||0,trigger:row};
    diagnosticPlayer=String(playerId);
    if(diagnosticReference===diagnosticPlayer){diagnosticReference='';try{sessionStorage.removeItem('rankingExplorerReference');}catch{}}
    diagnosticLoading();
    renderDiagnosticView('overview');
    const diagnosticScroll=document.querySelector('#diagnostic-modal .diag-scroll, #diagnostic-modal .diag-scroll-area, #diag-body');
    if(diagnosticScroll)diagnosticScroll.scrollTop=0;
    document.querySelector('#modal-close-btn')?.focus({preventScroll:true});
  }
  window.matchMedia?.('(max-width: 700px)').addEventListener?.('change',()=>{if(state.data)render();});
  document.querySelector('#diag-tabs')?.addEventListener('click',event=>{const tab=event.target.closest('.diag-tab');if(!tab||!diagnosticPlayer)return;event.stopImmediatePropagation();renderDiagnosticView(tab.id.replace('diag-tab-',''));},true);
  function mount() {updateModeLabel();urlState();load().catch(error=>{const host=document.querySelector('#rankings-content');if(!host)return;if(root.pfuyLoadError)root.pfuyLoadError.show(host,error,{detail:error.message});else host.innerHTML=`<div class="panel glass empty-state">${esc(error.message)}</div>`;});}
  root.RankingExplorer={mount,render,order,meta,openDiagnostic,playerIcon};
  const previousDiagnostic=root.openDiagnosticModal;
  root.openDiagnosticModal=function(playerId,opener){if(document.body.classList.contains('ranked-systems'))return openDiagnostic(playerId,opener);return previousDiagnostic?.(playerId);};
})(window);
