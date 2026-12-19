'use client';
import {useEffect,useState} from 'react';
import Board,{Brand} from './board';
import {validateContent,type Snapshot} from '../model';
import {authFetch} from './auth-client';
import {ScreenMediaCache,fingerprint,pollDelay,publishedImages} from '../media-cache';

export default function Screen({id}:{id:string}){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [token,setToken]=useState(''),[media,setMedia]=useState<ScreenMediaCache|null>(null);
  const [status,setStatus]=useState('CONNECTING'),[error,setError]=useState('');
  useEffect(()=>{
    const t=location.hash.slice(1),profile=new URLSearchParams(location.search).get('screen')||'';
    const cacheKey='lab-life-screen-'+id+'-'+profile,cache=new ScreenMediaCache(id,profile,t);
    const digest=fingerprint(t).catch(()=>null);
    let disposed=false,loading=false,failures=0,limited=false,etag='',timer:ReturnType<typeof setTimeout>|undefined;
    let present:Snapshot|null=null,request:AbortController|undefined;
    setSnapshot(null);setToken(t);setMedia(cache);setStatus('CONNECTING');setError('');
    const show=(data:Snapshot)=>{
      validateContent(data.content);
      if(data.id!==id||(profile?data.screen?.id!==profile:!!data.screen))throw Error('Unexpected display content.');
      cache.setAllowed(publishedImages(data.content,data.screen?.settings));
      present=data;
      if(!disposed)setSnapshot(data);
    };
    const forget=()=>{
      etag='';present=null;void cache.revoke();
      try{localStorage.removeItem(cacheKey)}catch{}
      if(!disposed)setSnapshot(null);
    };
    const schedule=()=>{
      if(disposed)return;
      clearTimeout(timer);
      timer=setTimeout(()=>void refresh(),pollDelay(failures,document.hidden,limited));
    };
    const refresh=async()=>{
      if(disposed||loading)return;
      clearTimeout(timer);
      if(!navigator.onLine){failures++;setStatus('OFFLINE · LAST SAVED CONTENT');schedule();return;}
      loading=true;request=new AbortController();
      try{
        if(!/^[a-f0-9]{64}$/.test(t)){forget();throw Error('Open the complete display link from the control panel.');}
        const headers:Record<string,string>={Authorization:'Bearer '+t};
        if(present&&etag)headers['If-None-Match']=etag;
        const r=await authFetch('/api/display?board='+encodeURIComponent(id)+(profile?'&screen='+encodeURIComponent(profile):''),{
          headers,cache:'no-store',signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)])
        });
        if(disposed)return;
        if([401,403,404].includes(r.status)){
          forget();failures=0;limited=false;setStatus('LINK REVOKED');
          setError('This screen is paused, removed or its link has been replaced. Ask your lab team to check its settings.');return;
        }
        limited=r.status===402||r.status===429;
        if(limited)throw Error('Service limit reached. Keeping the last saved content.');
        if(r.status===304&&present){
          failures=0;limited=false;setStatus('LIVE');setError('');return;
        }
        if(!r.ok)throw Error('Unable to reach the campus display.');
        const data=await r.json() as Snapshot;
        if(disposed)return;
        show(data);etag=r.headers.get('etag')||'';
        failures=0;limited=false;setStatus('LIVE');setError('');
        const tokenDigest=await digest;
        if(!disposed&&tokenDigest)try{localStorage.setItem(cacheKey,JSON.stringify({tokenDigest,snapshot:data,etag}));}catch{}
      }catch(e){
        if(!disposed){failures++;setStatus('OFFLINE · LAST SAVED CONTENT');setError(e instanceof Error?e.message:'Connection unavailable');}
      }finally{loading=false;request=undefined;schedule();}
    };
    const init=async()=>{
      try{
        const tokenDigest=await digest;
        if(disposed)return;
        const saved=JSON.parse(localStorage.getItem(cacheKey)||'null');
        if(/^[a-f0-9]{64}$/.test(t)&&saved&&(saved.token===t||tokenDigest&&saved.tokenDigest===tokenDigest)){
          show(saved.snapshot);etag=typeof saved.etag==='string'?saved.etag:'';
          setStatus('RECONNECTING');
          // Migrate older snapshots that stored the actual bearer token.
          if(tokenDigest)localStorage.setItem(cacheKey,JSON.stringify({tokenDigest,snapshot:saved.snapshot,etag}));
        }else if(saved)localStorage.removeItem(cacheKey);
      }catch{}
      if(!disposed)void refresh();
    };
    void init();
    const online=()=>{failures=0;limited=false;void refresh()};
    const visibility=()=>{if(!document.hidden){if(!limited)void refresh();}else schedule();};
    window.addEventListener('online',online);document.addEventListener('visibilitychange',visibility);
    let wake:WakeLockSentinel|null=null;
    const keepAwake=()=>{if(!document.hidden)navigator.wakeLock?.request('screen').then(v=>{if(disposed)v.release();else wake=v}).catch(()=>{})};
    keepAwake();document.addEventListener('visibilitychange',keepAwake);
    return()=>{disposed=true;clearTimeout(timer);request?.abort();cache.dispose();window.removeEventListener('online',online);document.removeEventListener('visibilitychange',visibility);document.removeEventListener('visibilitychange',keepAwake);wake?.release()};
  },[id]);
  return snapshot&&media&&token
    ?<Board key={JSON.stringify([id,snapshot.screen?.id,snapshot.screen?.settings])} content={snapshot.content} id={id} token={token} media={media} screenSettings={snapshot.screen?.settings} screenId={snapshot.screen?.id} connection={status} updatedAt={snapshot.updatedAt}/>
    :<div className="gate"><Brand/><div><span className="eyebrow">CAMPUS DISPLAY</span><h1>{error?'Let’s get connected.':'Getting your space ready.'}</h1><p>{error||'Loading the latest campus announcements and lab schedules.'}</p><small>This screen is for viewing only.</small></div></div>;
}
