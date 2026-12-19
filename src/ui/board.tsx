'use client';
import {useEffect,useRef,useState,type CSSProperties} from 'react';
import {authFetch} from './auth-client';
import type {ScreenMediaCache} from '../media-cache';
import AutoFitTitle from './auto-fit-title';
import {DEFAULT_APPEARANCE,DEFAULT_SCREEN,LABS,activePosters,submissionDays,calendarClosure,closureKind,pruneExpired,due,instant,openingWindows,shiftDate,localParts,nextClosure,nextSubmission,labName,displayDate,submissionProgramme,screenProgrammes,splitSubmissions,type Content,type ScreenSettings,type Programme,type Submission,type Poster} from '../model';
export function Brand(){return <div className="brand"><span className="brand-icon">L<span>↗</span></span><b>LAB LIFE</b><span className="brand-divider"/><span className="brand-campus">IE UNIVERSITY<br/>CREATIVE LABS</span></div>}
export function PosterImage({board,image,token,screen,media,onReady,alt='Published campus poster'}:{board:string;image:string;token?:string;screen?:string;media?:ScreenMediaCache;onReady?:()=>void;alt?:string}) {
 const [url,setUrl]=useState('');
 useEffect(()=>{
  let disposed=false,object='',retry:ReturnType<typeof setTimeout>|undefined,failures=0;
  const controller=new AbortController();
  setUrl('');
  const download=async(signal:AbortSignal)=>{
   const response=await authFetch(`/api/media?board=${encodeURIComponent(board)}&image=${encodeURIComponent(image)}${screen?'&screen='+encodeURIComponent(screen):''}`,{headers:token?{Authorization:`Bearer ${token}`}:{},cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
   if(!response.ok)throw Object.assign(Error('Image unavailable'),{status:response.status});
   return response.blob();
  };
  const load=()=>{(media?media.get(image,download):download(controller.signal)).then(blob=>{
   if(disposed)return;object=URL.createObjectURL(blob);setUrl(object);
  }).catch((error:Error&{status?:number})=>{
   if(disposed||[401,403,404].includes(error.status||0))return;
   failures++;retry=setTimeout(load,Math.min(300000,30000*2**Math.min(failures,4)));
  })};
  load();
  return()=>{disposed=true;controller.abort();clearTimeout(retry);if(object)URL.revokeObjectURL(object)};
 },[board,image,token,screen,media]);
 return url?<img className="poster-image" src={url} alt={alt} onLoad={onReady}/>:<div className="image-loading">Poster image unavailable</div>;
}
export function MiniCalendar({c,now,labs}:{c:Content;now:number;labs:ScreenSettings['labs']}){
 const today=localParts(new Date(now),c.timezone).date,[y,m]=today.split('-').map(Number),first=new Date(Date.UTC(y,m-1,1,12)),offset=(first.getUTCDay()+6)%7,start=new Date(+first-offset*86400000),length=Math.ceil((offset+new Date(Date.UTC(y,m,0)).getUTCDate())/7)*7;
 return <section className="mini-calendar"><div className="minor-heading"><span>THE MONTH AHEAD</span><b>{first.toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})}</b></div><div className="calendar-week">{'MTWTFSS'.split('').map((x,i)=><span key={i}>{x}</span>)}</div><div className="calendar-grid">{Array.from({length},(_,i)=>{
  const d=new Date(+start+i*86400000),key=d.toISOString().slice(0,10),weekend=d.getUTCDay()===0||d.getUTCDay()===6,kind=calendarClosure(c,key,labs),closed=labs.every(l=>openingWindows(l,c,key).length===0);
  const label=key+(key===today?' · Today':'')+(kind?' · '+(kind==='full'?'Full closure':'Partial closure'):closed?' · Closed':' · Open');
  return <div key={key} data-date={key} data-closure={kind||undefined} aria-label={label} className={'calendar-day '+(d.getUTCMonth()!==m-1?'muted ':'')+(weekend||closed&&!kind?'closed-day ':'')+(!weekend&&kind?'closure-day '+kind+'-closure-day':'')}><span className={key===today?'is-today':''}>{d.getUTCDate()}</span></div>
 })}</div></section>;
}

function SubmissionPanel({items,programme,c,now}:{items:Submission[];programme?:Programme;c:Content;now:number}){
 const next=nextSubmission({...c,submissions:items},now),days=next?submissionDays(next,c,now):null,r=days===null?null:{number:days===0?'Today':String(days),unit:days===0?'DUE TODAY':days===1?'DAY LEFT':'DAYS LEFT'};
 return <article className={'countdown-panel programme-panel programme-'+(programme||'all')}><div className="minor-heading"><span>{programme?programme+' · CLOSEST SUBMISSION':'CLOSEST SUBMISSION'}</span></div><div className="countdown-inner"><div className="submission-copy"><AutoFitTitle text={next?.title||'A fresh canvas.'}/><span className="event-type">{next?next.type+' SUBMISSION':'NOTHING DUE'}</span><p>{next?displayDate(next.date):'No upcoming submissions'}</p></div><div className={'countdown-figure'+(days===0?' due-today':'')} data-digits={r?.number.length||1}><strong>{r?.number||'—'}</strong><span>{r?r.unit:'ALL CLEAR'}</span></div></div></article>
}
export function queueDays(item:Submission,c:Content,now:number){const n=submissionDays(item,c,now);return n<0?'Overdue':n===0?'Today':n+' '+(n===1?'day':'days')}
export function submissionPage(items:Submission[],page:number,capacity:number){const size=Math.max(1,capacity),pages=Math.max(1,Math.ceil(items.length/size));return items.slice((page%pages)*size,(page%pages+1)*size)}
function NextSubmissions({c,now}:{c:Content;now:number}){
 const ref=useRef<HTMLDivElement>(null),[capacity,setCapacity]=useState(3),[page,setPage]=useState(0),items=c.submissions.filter(s=>!s.completed).sort((a,b)=>due(a,c)-due(b,c)),pages=Math.max(1,Math.ceil(items.length/capacity));
 const signature=items.map(s=>s.id+':'+s.date+':'+s.time).join('|');
 useEffect(()=>{const el=ref.current;if(!el)return;const measure=()=>{const bounds=el.getBoundingClientRect(),canvas=document.createElement('canvas'),context=canvas.getContext('2d');if(context)context.font='11px '+getComputedStyle(el).fontFamily;const textWidth=Math.max(80,bounds.width-100),longest=context?Math.max(0,...items.map(s=>context.measureText(s.title).width)):0,lines=Math.ceil(longest/textWidth)+1,min=Math.max(48,Math.min(76,window.innerHeight*.07),lines*13.2+28);setCapacity(Math.max(1,Math.min(10,Math.floor(bounds.height/min))))};measure();if(typeof ResizeObserver==='undefined')return;const observer=new ResizeObserver(measure);observer.observe(el);document.fonts?.ready.then(measure);return()=>observer.disconnect()},[signature]);
 useEffect(()=>setPage(0),[signature,capacity]);useEffect(()=>{if(pages<2)return;const t=setInterval(()=>setPage(p=>p+1),12000);return()=>clearInterval(t)},[pages]);
 return <section className="next-submissions-card" aria-label="Next submissions"><div className="minor-heading"><span>NEXT SUBMISSIONS</span><small>{items.length} scheduled</small></div><div className="next-submissions-list" ref={ref} style={{gridTemplateRows:'repeat('+capacity+',minmax(0,1fr))'}}>{submissionPage(items,page,capacity).map(s=><article className="next-submission-row" key={s.id}><div><AutoFitTitle as="h3" text={s.title}/><small>{submissionProgramme(s)||'Shared'} · {displayDate(s.date)}</small></div><b>{queueDays(s,c,now)}</b></article>)}</div>{!items.length&&<p className="queue-empty">No upcoming submissions.</p>}{pages>1&&<small className="queue-pages">Page {page%pages+1} / {pages}</small>}</section>
}
function ClosurePanel({c,now,title}:{c:Content;now:number;title:string}){
 const closure=nextClosure(c,now),active=closure&&instant(closure.start,c.timezone)<=now,kind=closure?closureKind(closure,c):null;
 const date=(v:string)=>new Date(instant(v,c.timezone)).toLocaleDateString('en-GB',{timeZone:c.timezone,weekday:'short',day:'numeric',month:'short'}),time=(v:string)=>new Date(instant(v,c.timezone)).toLocaleTimeString('en-GB',{timeZone:c.timezone,hour:'2-digit',minute:'2-digit'});
 return <section className={'closure-card '+(kind?kind+'-closure-card':'no-closure-card')} aria-label="Announcements"><div className="minor-heading"><span>ANNOUNCEMENTS</span></div><h2>{closure?.title||'No planned closures'}</h2><span className="closure-status">{closure?((active?'CURRENTLY CLOSED · ':'')+(kind==='full'?'FULL CLOSURE':'PARTIAL CLOSURE')):'REGULAR OPENING HOURS'}</span>{closure?<><div className="closure-dates"><div><span>CLOSED FROM</span><strong>{date(closure.start)}</strong><b>{time(closure.start)}</b></div><div><span>UNTIL</span><strong>{date(closure.end)}</strong><b>{time(closure.end)}</b></div></div><p className="closure-labs">{closure.labs.map(labName).join(' + ')}</p></>:<p className="closure-labs">All spaces follow their regular schedule.</p>}</section>
}
export function PosterSlides({posters,index,id,token,screenId,media}:{posters:Poster[];index:number;id:string;token?:string;screenId?:string;media?:ScreenMediaCache}){
 const requested=posters[index%Math.max(1,posters.length)],next=posters[(index+1)%Math.max(1,posters.length)];
 // Keep the same React key (and decoded blob URL) when a preloaded slide becomes
 // current, or the current slide becomes the outgoing slide.
 const key=(p:Poster|undefined)=>JSON.stringify([id,screenId||'',token||'',p?.id||'',p?.image||'']);
 const [ready,setReady]=useState<Set<string>>(()=>new Set()),[shown,setShown]=useState<{current:Poster|undefined;previous:Poster|undefined}>(()=>({current:requested,previous:undefined}));
 const requestedKey=key(requested),currentKey=key(shown.current),previousKey=shown.previous?key(shown.previous):'';
 const layers=[...new Map([shown.previous,shown.current,requested,next].filter(p=>!p||posters.some(item=>item.id===p.id)).filter((p):p is Poster=>!!p).map(p=>[key(p),p])).values()];
 const mountedKeys=layers.map(key).sort().join('|');
 useEffect(()=>{const valid=new Set(layers.map(key));setReady(old=>{const kept=new Set([...old].filter(k=>valid.has(k)));return kept.size===old.size?old:kept})},[mountedKeys]);
 useEffect(()=>{if(requested?.image&&!ready.has(requestedKey))return;setShown(old=>key(old.current)===requestedKey?(old.current===requested?old:{...old,current:requested}):{current:requested,previous:old.current})},[requested,requestedKey,ready]);
 useEffect(()=>{if(!shown.previous)return;const t=setTimeout(()=>setShown(old=>({...old,previous:undefined})),900);return()=>clearTimeout(t)},[currentKey,previousKey]);
 return <>{layers.map(p=>{const k=key(p),current=k===currentKey,old=k===previousKey;return <div key={k} data-poster-id={p.id} className={'poster-slide '+(current?(shown.previous?'fade-slide':'current-slide'):old?'previous-slide':'preload-slide')} aria-hidden={!current||undefined}>{p.image?<PosterImage board={id} image={p.image} token={token} screen={screenId} media={media} onReady={()=>setReady(old=>old.has(k)?old:new Set([...old,k]))}/>:<><span className="poster-kicker">{p.subtitle||'WELCOME TO YOUR CREATIVE LABS'}</span><h1>{p.title||'Ideas happen\nhere.'}</h1><div className="poster-symbol" aria-hidden="true">↗</div><p className="poster-body">{p.body||'A place to think, experiment and create.'}</p></>}<div className="poster-footer">{!p.image&&<span>CREATIVE LABS / IE UNIVERSITY</span>}<div className="poster-progress">{posters.map(x=><i key={x.id} className={x.id===p.id?'selected':''}/>)}</div></div></div>})}{!layers.length&&<div className="poster-slide"><span className="poster-kicker">WELCOME TO YOUR CREATIVE LABS</span><h1>Ideas happen<br/>here.</h1><p className="poster-body">A place to think, experiment and create.</p></div>}</>;
}

export default function Board({content:source,id,token,connection='LIVE',updatedAt,screenSettings,screenId,media}:{content:Content;id:string;token?:string;connection?:string;updatedAt?:string;screenSettings?:ScreenSettings;screenId?:string;media?:ScreenMediaCache}){
 const [now,setNow]=useState(Date.now()),[posterIndex,setPosterIndex]=useState(0);
 const c=pruneExpired(source,now),settings={...DEFAULT_SCREEN,rotation:c.rotation,...screenSettings},appearance={...DEFAULT_APPEARANCE,...c.appearance,...(settings.logo?{logo:settings.logo}:{})},title=settings.labs.map(labName).join(' + '),programmes=screenProgrammes(settings),split=splitSubmissions(settings);

 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t)},[]);useEffect(()=>{if(settings.layout==='information')return;const t=setInterval(()=>setPosterIndex(i=>i+1),settings.rotation*1000);return()=>clearInterval(t)},[settings.rotation,settings.layout]);
 const today=localParts(new Date(now),c.timezone).date,posters=activePosters(c,now),p=posters[posterIndex%Math.max(1,posters.length)],columns=split?programmes.length:1;
 const rows=[settings.showLabStatus?'minmax(0,'+(settings.labs.length===1?1.05:settings.labs.length===2?1.35:1.8)+'fr)':'0px',settings.showSubmissions?'minmax(0,1.45fr)':'0px',settings.showCalendar||settings.showClosures?'minmax(0,1.7fr)':'0px'].join(' ');
 return <div className={'display-board fitted-display porcelain-display layout-'+settings.layout+' text-'+settings.textScale+' font-'+appearance.font+' tone-'+appearance.posterTone} data-labs={settings.labs.length} style={{'--button-radius':appearance.buttonRadius+'px','--closure-color':'#FF4245','--partial-closure-color':'#FFC18A','--today-color':'#141414','--closed-day-color':'#EEEEEE'} as CSSProperties}>
 <header className="display-header">{appearance.logo&&<div className="display-brand"><div className="campus-logo"><PosterImage board={id} image={appearance.logo} token={token} screen={screenId} media={media} alt="Screen logo"/></div></div>}<div className="display-date"><b>{new Date(now).toLocaleDateString('en-GB',{timeZone:c.timezone,weekday:'long',day:'numeric',month:'long'})}<span className="display-clock">{new Date(now).toLocaleTimeString('en-GB',{timeZone:c.timezone,hour:'2-digit',minute:'2-digit',second:'2-digit'})}</span></b></div></header>
 <div className="display-main"><div className="information" data-submissions={settings.showSubmissions} style={{gridTemplateRows:rows}}>
 <section className="lab-strip" aria-label="Opening hours" style={settings.showLabStatus?undefined:{display:'none'}}>{[today,shiftDate(today,1)].map((date,i)=><article className={'opening-widget '+(i?'tomorrow-hours':'today-hours')} key={date}><div className="opening-heading"><span>{i?'TOMORROW':'TODAY'}</span><time dateTime={date}>{displayDate(date)}</time></div><div className="opening-labs">{settings.labs.map(l=>{const windows=openingWindows(l,c,date);return <div className="opening-lab" key={l}><h3>{labName(l)}</h3><div data-ranges={windows.length}>{windows.length?windows.map(w=><span className="hours-range" key={w.open}>{w.open}–{w.close}</span>):<span className="hours-range">Closed</span>}</div></div>})}</div></article>)}</section>
 <div className="countdowns submission-row" data-panels={columns} style={{display:settings.showSubmissions?undefined:'none','--submission-columns':columns} as CSSProperties}>{split?programmes.map(programme=><SubmissionPanel key={programme} programme={programme} items={c.submissions.filter(s=>!submissionProgramme(s)||submissionProgramme(s)===programme)} c={c} now={now}/>):<SubmissionPanel items={c.submissions} c={c} now={now}/>}</div>{settings.showSubmissions&&<NextSubmissions c={c} now={now}/>}
 <div className={'lower-row '+(!settings.showCalendar||!settings.showClosures?'single-lower':'')} style={settings.showCalendar||settings.showClosures?undefined:{display:'none'}}>{settings.showCalendar&&<MiniCalendar c={c} now={now} labs={settings.labs}/>}{settings.showClosures&&<ClosurePanel c={c} now={now} title={title}/>}</div>
 </div><section className={'poster-panel '+(p?.image?'has-image':'')} aria-label="Campus announcements">{settings.layout!=='information'&&<PosterSlides posters={posters} index={posterIndex} id={id} token={token} screenId={screenId} media={media}/>}</section></div>
 <footer className="display-footer"><span className="connection"><i/>{connection==='LIVE'?'Connected':connection} · {c.timezone}</span></footer></div>;
}
