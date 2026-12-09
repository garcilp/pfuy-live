(function(root){
  'use strict';
  const dialog=document.getElementById('ranking-guide-dialog');
  if(!dialog||!root.RankingGuideContent)return;
  const nav=dialog.querySelector('.ranking-guide-nav'),body=dialog.querySelector('.ranking-guide-content'),close=dialog.querySelector('.ranking-guide-close'),language=dialog.querySelector('.ranking-guide-language');
  const ids=['overview','skill','placements','quality_wins','consistency','overperformance','overall','example','limits'];
  const label=(en,es)=>root.i18n?.getLang?.()==='es'?es:en;
  let context={minEvents:3,N:8,M:4,K:10,weights:{skill:45,placements:20,qw:25,consistency:10},thresholds:{},game:'',trueskillNote:{en:'',es:''},fromUrl:false,opener:null,observer:null};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function inline(s){return esc(s).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>');}
  function ordinal(n,lang){n=Number(n)||0;if(lang==='es')return `${n}.º`;return root.PRBadges?.getOrdinal?.(n)||String(n);}
  function fmt(n){return new Intl.NumberFormat(root.i18n?.getLang?.()==='es'?'es-UY':'en-US',{maximumFractionDigits:0}).format(n);}
  function values(lang){
    const table=context.thresholds?.[context.game]?.table||{};
    const points=[1,2,3,4,5,7,9,13,17,25].map((tier,k)=>`${ordinal(tier,lang)} = ${fmt(Math.round(1000*.7**k))}`).join(', ');
    const note=context.trueskillNote?.[lang]||'';
    return {minEvents:context.minEvents,N:context.N,M:context.M,K:context.K,'w.skill':context.weights.skill,'w.placements':context.weights.placements,'w.qw':context.weights.qw,'w.consistency':context.weights.consistency,placementPoints:points,T1:ordinal(table['1']||3,lang),T2:ordinal(table['2']||4,lang),T8:ordinal(table['8']||9,lang),TRUESKILL_NOTE:note};
  }
  function render(sectionId){
    const activeElement=document.activeElement;
    const restoreSection=dialog.contains(activeElement)?activeElement.dataset?.guideLink:'';
    const restoreTitle=dialog.contains(activeElement)&&activeElement.id==='ranking-guide-title';
    const lang=root.i18n?.getLang?.()==='es'?'es':'en',copy=root.RankingGuideContent[lang],vals=values(lang);
    language.textContent=lang==='es'?'EN':'ES';
    language.setAttribute('aria-label',lang==='es'?'Switch to English':'Cambiar a español');
    const fill=s=>String(s).replace(/\{\{([^}]+)\}\}/g,(_,key)=>vals[key]??'');
    nav.innerHTML=`<div class="ranking-guide-nav-title">${esc(label('Guide sections','Secciones'))}</div><div class="ranking-guide-nav-links">${copy.sections.map(s=>`<a href="#guide-${s.id}" data-guide-link="${s.id}">${esc(s.title)}</a>`).join('')}</div>`;
    body.innerHTML=`<header class="ranking-guide-header"><span class="eyebrow mono">${esc(label('RANKING EXPLORER','EXPLORADOR DE RANKINGS'))}</span><h1 id="ranking-guide-title" tabindex="-1">${esc(copy.title)}</h1><p>${esc(copy.intro)}</p></header>${copy.sections.map(s=>{
      let paragraphs=s.paragraphs;
      if(s.id==='consistency') paragraphs=paragraphs.slice(0,2).concat(context.thresholds?.[context.game]?.table?(vals.TRUESKILL_NOTE?[vals.TRUESKILL_NOTE]:[]):[paragraphs[2].replace(' {{TRUESKILL_NOTE}}','')]);
      return `<section class="ranking-guide-section" id="guide-${s.id}" data-guide-section="${s.id}" style="--guide-hue:${s.hue}"><h2>${esc(s.title)}</h2><p class="ranking-guide-question">${esc(s.question)}</p>${paragraphs.map(p=>`<p>${inline(fill(p))}</p>`).join('')}${s.id==='example'?exampleTable(lang):''}</section>`;
    }).join('')}`;
    if(body.innerHTML.includes('{{'))throw new Error('Unresolved ranking guide placeholder.');
    nav.querySelectorAll('[data-guide-link]').forEach(a=>a.addEventListener('click',e=>{e.preventDefault();goTo(a.dataset.guideLink);}));
    observeSections(sectionId);
    if(restoreSection)nav.querySelector(`[data-guide-link="${CSS.escape(restoreSection)}"]`)?.focus({preventScroll:true});
    else if(restoreTitle)body.querySelector('#ranking-guide-title')?.focus({preventScroll:true});
  }
  function exampleTable(lang){const es=lang==='es',weights=[context.weights.skill,context.weights.placements,context.weights.qw,context.weights.consistency],pct=[90,80,70,60],contrib=pct.map((p,i)=>p*weights[i]/100),nums=x=>new Intl.NumberFormat(es?'es-UY':'en-US',{minimumFractionDigits:1,maximumFractionDigits:1}).format(x),rows=[['Skill','3,800',pct[0],weights[0],contrib[0]],['Placements','1,730',pct[1],weights[1],contrib[1]],['Quality Wins','≈19',pct[2],weights[2],contrib[2]],['Consistency','73.1',pct[3],weights[3],contrib[3]]];return `<div class="ranking-guide-table-wrap"><table class="ranking-guide-table"><caption>${esc(label('Example percentiles; contribution with the default weights','Percentiles de ejemplo; aporte con los pesos por defecto'))}</caption><thead><tr>${[es?'Sistema':'System',es?'Puntaje':'Score',es?'Percentil':'Percentile',es?'Peso':'Weight',es?'Aporte':'Contribution'].map(x=>`<th scope="col">${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr><th scope="row">${r[0]}</th><td>${r[1]}</td><td>${r[2]}</td><td>${nums(r[3])}%</td><td>${nums(r[4])}</td></tr>`).join('')}<tr class="overall-row"><th scope="row">Overall</th><td>80.0</td><td>—</td><td>100%</td><td>${nums(contrib.reduce((a,b)=>a+b,0))}</td></tr></tbody></table></div>`;}
  function setActiveNav(id){nav.querySelectorAll('[data-guide-link]').forEach(a=>{const active=a.dataset.guideLink===id;a.classList.toggle('active',active);if(active)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current');});}
  function goTo(id,instant=false){const target=body.querySelector(`#guide-${CSS.escape(id)}`);if(!target)return;setActiveNav(id);target.scrollIntoView({block:'start',behavior:instant||matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});}
  function observeSections(initial){context.observer?.disconnect();const headings=[...body.querySelectorAll('[data-guide-section] h2')];context.observer=new IntersectionObserver(entries=>{const visible=entries.filter(e=>e.isIntersecting).sort((a,b)=>Math.abs(a.boundingClientRect.top-body.getBoundingClientRect().top)-Math.abs(b.boundingClientRect.top-body.getBoundingClientRect().top))[0];if(!visible)return;setActiveNav(visible.target.closest('[data-guide-section]')?.dataset.guideSection);},{root:body,rootMargin:'-5% 0px -85% 0px',threshold:0});headings.forEach(h=>context.observer.observe(h));if(initial)goTo(initial);}
  function open(id,opener){if(dialog.open){if(id)goTo(id);return;}const diagnostic=document.getElementById('diagnostic-modal');if(diagnostic?.open)diagnostic.close();context.opener=opener||document.activeElement;render(id);dialog.showModal();document.body.classList.add('ranking-guide-scroll-locked');body.scrollTop=0;dialog.querySelector('#ranking-guide-title').focus({preventScroll:true});if(id)root.requestAnimationFrame(()=>goTo(id,true));}
  function finish(){if(dialog.open)dialog.close();}
  close.addEventListener('click',finish);
  language.addEventListener('click',()=>root.i18n?.setLang?.(root.i18n.getLang()==='es'?'en':'es'));
  dialog.addEventListener('click',e=>{if(e.target===dialog)finish();});
  dialog.addEventListener('close',()=>{context.observer?.disconnect();document.body.classList.remove('ranking-guide-scroll-locked');if(context.fromUrl){const u=new URL(location.href);u.searchParams.delete('guide');history.replaceState(history.state,'',u.pathname+(u.search?u.search:'')+u.hash);context.fromUrl=false;}const opener=context.opener;root.setTimeout(()=>opener?.focus?.({preventScroll:true}),0);});
  dialog.addEventListener('cancel',e=>{e.preventDefault();finish();});
  dialog.addEventListener('keydown',e=>{if(e.key!=='Tab')return;const items=[...dialog.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(el=>el.getClientRects().length);if(!items.length)return;const first=items[0],last=items.at(-1),title=dialog.querySelector('#ranking-guide-title');if(document.activeElement===title){e.preventDefault();(e.shiftKey?last:first).focus();}else if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}});
  document.addEventListener('click',e=>{const tile=e.target.closest('[data-open-ranking-guide]');if(tile){open('',tile);return;}const link=e.target.closest('[data-guide-section-link]');if(link){e.preventDefault();open(link.dataset.guideSectionLink,link);}});
  root.i18n?.onChange?.(()=>{if(dialog.open){const current=nav.querySelector('[aria-current="location"]')?.dataset.guideLink;render(current);}});
  root.RankingExplorerGuide={update(next){context={...context,...next,weights:{...context.weights,...next.weights},trueskillNote:{...context.trueskillNote,...next.trueskillNote}};if(dialog.open)render(nav.querySelector('[aria-current="location"]')?.dataset.guideLink);},open};
  const initial=new URL(location.href).searchParams.get('guide');
  if(initial&&ids.includes(initial)){context.fromUrl=true;root.setTimeout(()=>open(initial,document.querySelector('#section-tabs')),0);}
})(window);
