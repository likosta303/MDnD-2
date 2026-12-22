import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { supabase, errorMessage } from '../services/supabase';
import { BASE_CELL, clamp } from './tableModel';
import type { Camera, GridConfig, MapConfig } from './tableModel';

type Kind = 'character' | 'creature';
type Team = 'ally' | 'neutral' | 'enemy';
type Token = { id:string; kind:Kind; source_id:string; name:string; cells:number; col:number; row:number;
  team:Team; hp:number; max_hp:number; ac:number; speed:number; claimed_by:string|null; revision:number };
type Source = { id:string; name:string };
type Props = { sessionId:string; master:boolean; map:MapConfig|null; grid:GridConfig|undefined; camera:Camera;
  size:{width:number;height:number}; panel:HTMLDivElement|null; disabled:boolean; ready:boolean };
type Drag = { id:string; pointerId:number; startX:number; startY:number; col:number; row:number;
  revision:number; zoom:number; angle:number; cell:number; nextCol:number; nextRow:number };
type Change = 'add'|'move'|'claim'|'release'|'remove'|'team'|'hp';
type Args = {p_token?:string;p_kind?:Kind;p_source?:string;p_team?:Team;p_col?:number;p_row?:number;p_revision?:number;p_hp?:number};
const teamColors:Record<Team,string>={ally:'#50d28d',neutral:'#69a9f5',enemy:'#f16b72'};
const teamNames:Record<Team,string>={ally:'Друг',neutral:'Нейтральный',enemy:'Враг'};
const safePortrait=(p:unknown):p is string=>typeof p==='string' && p.length<=220000 && /^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(p);
const cellIndex=(n:number)=>clamp(Math.round(n),-10000,10000);

export function tokenOrigin(map:MapConfig,grid:GridConfig) {
  const cell=BASE_CELL*grid.scale/100;
  return {cell,x:-map.width*map.scale/200+cell*grid.offsetX/100,y:-map.height*map.scale/200+cell*grid.offsetY/100};
}
export function localDelta(dx:number,dy:number,zoom:number,angle:number) {
  const a=angle*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  return {x:(dx*c+dy*s)/zoom,y:(-dx*s+dy*c)/zoom};
}
const style=`
.mdnd-tokens{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1}
.mdnd-token-world{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0}
.vtt-table .mdnd-token{position:absolute;display:block;border:0;min-width:0;min-height:0;padding:0;margin:0;border-radius:0;background:transparent!important;touch-action:none;user-select:none;pointer-events:none}
.vtt-table .mdnd-token[data-control="yes"]{pointer-events:auto;cursor:grab}
.vtt-table .mdnd-token[data-control="yes"]:active{cursor:grabbing}
.mdnd-token-art{position:absolute;inset:0;overflow:hidden;border:2.5px solid var(--team);border-radius:50%;box-shadow:0 0 12px var(--team);display:grid;place-items:center;background:#282330;color:#f4e1b7;font-weight:700;line-height:1}
.mdnd-token[data-selected="yes"] .mdnd-token-art{outline:3px solid #ffe4a6;outline-offset:2px}
.mdnd-token-art img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;user-select:none}
.mdnd-token-name{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);max-width:180%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:#141217e8;border:1px solid #514657;color:white;font-weight:600;border-radius:4px;padding:2px 5px;pointer-events:none}
.mdnd-token-hp{position:absolute;left:1px;right:1px;bottom:1px;height:22%;min-height:5px;border:1px solid #151419;border-radius:4px;overflow:hidden;background:#651f2a;display:grid;place-items:center;color:white;font-weight:700;text-shadow:0 1px 2px #000;pointer-events:none}
.mdnd-token-hp i{position:absolute;inset:0 auto 0 0;background:#26884b}
.mdnd-token-hp span{position:relative;line-height:1}
.mdnd-token-notice{position:absolute;z-index:3;left:12px;bottom:76px;max-width:min(340px,90vw);border:1px solid #987b8c;border-radius:9px;padding:8px 10px;background:#382b3b;color:#ffe2eb;font-size:12px;pointer-events:none}
.mdnd-token-panel h3{margin:0}
.mdnd-token-panel label{display:grid;gap:4px;color:#dbd2df;font-size:13px}
.mdnd-token-panel select,.mdnd-token-panel input{max-width:100%;min-width:0}
.mdnd-token-row{display:grid;grid-template-columns:42px minmax(0,1fr);gap:8px;padding:8px;border:1px solid #514657;border-radius:8px;align-items:center}
.mdnd-token-row img,.mdnd-token-avatar{width:42px;height:42px;object-fit:cover;border-radius:6px;background:#332d3a;display:grid;place-items:center;font-weight:bold;border:2px solid var(--team)}
.mdnd-token-row strong{display:block;overflow-wrap:anywhere}
.mdnd-token-row small{display:block}
.mdnd-token-row button{grid-column:1/-1}
.mdnd-token-actions{display:grid;gap:8px;border:1px solid #65534d;border-radius:8px;padding:10px;background:#2b2530}
`;

export default function Tokens({sessionId,master,map,grid,camera,size,panel,disabled,ready}:Props) {
  const [tokens,setTokens]=useState<Token[]>([]);
  const [portraits,setPortraits]=useState<Record<string,string>>({});
  const [userId,setUserId]=useState('');
  const [kind,setKind]=useState<Kind>('character');
  const [team,setTeam]=useState<Team>('ally');
  const [sources,setSources]=useState<Source[]>([]);
  const [source,setSource]=useState('');
  const [sourceBusy,setSourceBusy]=useState(false);
  const [sourceRefresh,setSourceRefresh]=useState(0);
  const [selected,setSelected]=useState('');
  const [hpInput,setHpInput]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [readError,setReadError]=useState('');
  const [preview,setPreview]=useState<{id:string;col:number;row:number}|null>(null);
  const live=useRef(true),serial=useRef(0),busyRef=useRef(false);
  const drag=useRef<Drag|null>(null);
  const attempted=useRef(new Set<string>());
  const overlay=useRef<HTMLDivElement>(null);
  const origin=map&&grid?tokenOrigin(map,grid):null;
  const canOperate=ready&&!disabled&&!!userId;
  const selectedToken=tokens.find(t=>t.id===selected);
  const mine=tokens.find(t=>t.claimed_by===userId && !!userId);

  const refresh=useCallback(async()=>{
    const seq=++serial.current;
    try {
      const { data,error }=await supabase.rpc('vtt2_list_tokens',{p_session:sessionId});
      if(error)throw error;
      if(!live.current||seq!==serial.current)return;
      const next=(data??[]) as Token[];
      setTokens(next);
      setReadError('');
      const missing=next.map(t=>t.id).filter(id=>!attempted.current.has(id));
      for(const id of missing)attempted.current.add(id);
      // Fetch the large image separately in small groups.
      for(let i=0;i<missing.length;i+=12){
        const ids=missing.slice(i,i+12);
        const {data:photos,error:photoError}=await supabase.from('vtt_session_tokens').select('id,portrait').eq('session_id',sessionId).in('id',ids);
        if(!live.current)return;
        if(photoError){ids.forEach(id=>attempted.current.delete(id));continue;}
        const incoming:Record<string,string>={};
        for(const p of photos??[])incoming[p.id]=safePortrait(p.portrait)?p.portrait:'';
        setPortraits(old=>({...old,...incoming}));
      }
    }catch(e){if(live.current&&seq===serial.current)setReadError(errorMessage(e));}
  },[sessionId]);

  useEffect(()=>{
    live.current=true;
    void supabase.auth.getSession().then(({data,error})=>{
      if(!live.current)return;
      if(error||!data.session)setReadError('Нет гостевого подключения.');
      else setUserId(data.session.user.id);
    });
    let stopped=false;
    let timer:number|null=null;
    const schedule=()=>{
      if(stopped||document.hidden||timer!==null)return;
      timer=window.setTimeout(()=>{
        timer=null;
        if(!stopped)void refresh();
      },40);
    };
    const channel=supabase.channel('token-sync-'+sessionId+'-'+crypto.randomUUID())
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'vtt_token_signals',filter:'session_id=eq.'+sessionId},schedule)
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'vtt_token_signals',filter:'session_id=eq.'+sessionId},schedule)
      .subscribe(status=>{if(status==='SUBSCRIBED')schedule();});
    void refresh();
    const interval=window.setInterval(()=>{if(!document.hidden)void refresh();},2000);
    const onVisible=()=>{if(!document.hidden)void refresh();};
    document.addEventListener('visibilitychange',onVisible);
    return()=>{
      stopped=true;
      live.current=false;
      ++serial.current;
      if(timer!==null)window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange',onVisible);
      void supabase.removeChannel(channel);
    };
  },[refresh,sessionId]);
  const panelOpen=!!panel;
  useEffect(()=>{
    if(!master||!userId||!panelOpen)return;
    let stopped=false;
    setSources([]);setSource('');setSourceBusy(true);
    const table=kind==='character'?'vtt_characters':'vtt_creatures';
    void (async()=>{
      try{
        const {data,error}=await supabase.from(table).select('id,name').eq('owner_id',userId).order('name').limit(500);
        if(error)throw error;
        if(!stopped)setSources((data??[]) as Source[]);
      }catch(e){if(!stopped)setError(errorMessage(e));}
      finally{if(!stopped)setSourceBusy(false);}
    })();
    return()=>{stopped=true;};
  },[kind,master,userId,panelOpen,sourceRefresh]);

  useEffect(()=>{setHpInput(selectedToken?String(selectedToken.hp):'');},[selectedToken?.id,selectedToken?.hp]);
  useEffect(()=>{if(selected&&!tokens.some(t=>t.id===selected))setSelected('');},[selected,tokens]);

  async function change(action:Change,args:Args={}){
    if(busyRef.current||!userId)return;
    busyRef.current=true;setBusy(true);setError('');
    try{
      const {error}=await supabase.rpc('vtt2_change_token',{p_session:sessionId,p_action:action,...args});
      if(error)throw error;
      await refresh();
    }catch(e){if(live.current)setError(errorMessage(e));}
    finally{busyRef.current=false;if(live.current){setBusy(false);setPreview(null);}}
  }
  function add(){
    if(!source||!origin||!map||!canOperate||!master)return;
    const center=localDelta(-camera.x,-camera.y,camera.zoom,map.rotation);
    let col=cellIndex((center.x-origin.x)/origin.cell-.5),row=cellIndex((center.y-origin.y)/origin.cell-.5);
    // Prefer an empty neighbouring cell when the centre is occupied.
    const baseCol=col,baseRow=row;
    let found=false;
    for(let radius=0;radius<8&&!found;radius++){
      for(let dy=-radius;dy<=radius&&!found;dy++)for(let dx=-radius;dx<=radius&&!found;dx++){
        if(Math.max(Math.abs(dx),Math.abs(dy))!==radius)continue;
        const x=cellIndex(baseCol+dx),y=cellIndex(baseRow+dy);
        if(!tokens.some(t=>x>=t.col&&x<t.col+t.cells&&y>=t.row&&y<t.row+t.cells)){col=x;row=y;found=true;}
      }
    }
    void change('add',{p_kind:kind,p_source:source,p_team:team,p_col:col,p_row:row});
  }
  function control(t:Token){return canOperate&&(master||(t.kind==='character'&&t.claimed_by===userId));}
  function down(e:ReactPointerEvent<HTMLButtonElement>,t:Token){
    if(!origin||!map||!control(t)||busyRef.current||drag.current||e.button!==0)return;
    e.preventDefault();e.stopPropagation();setSelected(t.id);
    drag.current={id:t.id,pointerId:e.pointerId,startX:e.clientX,startY:e.clientY,col:t.col,row:t.row,
      revision:t.revision,zoom:camera.zoom,angle:map.rotation,cell:origin.cell,nextCol:t.col,nextRow:t.row};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e:ReactPointerEvent<HTMLButtonElement>){
    const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;
    e.preventDefault();e.stopPropagation();
    const delta=localDelta(e.clientX-d.startX,e.clientY-d.startY,d.zoom,d.angle);
    d.nextCol=cellIndex(d.col+delta.x/d.cell);d.nextRow=cellIndex(d.row+delta.y/d.cell);
    setPreview({id:d.id,col:d.nextCol,row:d.nextRow});
  }
  function end(e:ReactPointerEvent<HTMLButtonElement>,cancel=false){
    const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;
    drag.current=null;
    if(cancel||!canOperate||(d.nextCol===d.col&&d.nextRow===d.row)){setPreview(null);return;}
    void change('move',{p_token:d.id,p_col:d.nextCol,p_row:d.nextRow,p_revision:d.revision});
  }
  useEffect(()=>{
    if(!canOperate){drag.current=null;setPreview(null);}
  },[canOperate,map?.path,origin?.cell,map?.rotation]);

  const available=sources.filter(s=>kind==='creature'||!tokens.some(t=>t.kind==='character'&&t.source_id===s.id));
  const choices=master?tokens:tokens.filter(t=>t.kind==='character');
  const panelUi=<section className="mdnd-token-panel">
    <h3>{master?'Токены':'Выбор персонажа'}</h3>
    {readError&&<small role="alert">Токены: {readError}</small>}
    {error&&<small role="alert">{error}</small>}
    {master&&<>
      <label>Тип<select value={kind} disabled={busy} onChange={e=>{const k=e.target.value as Kind;setKind(k);setTeam(k==='character'?'ally':'enemy');}}><option value="character">Персонаж</option><option value="creature">Существо</option></select></label>
      <label>Из коллекции<select value={source} onChange={e=>setSource(e.target.value)} disabled={sourceBusy||busy}><option value="">{sourceBusy?'Загрузка…':'Выберите карточку'}</option>{available.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      {!available.length&&!sourceBusy&&<small>Нет свободных карточек этого типа. Создайте их в главном меню.</small>}
      <label>Сторона<select value={team} onChange={e=>setTeam(e.target.value as Team)} disabled={busy}>{Object.entries(teamNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <button disabled={!canOperate||busy||!available.some(s=>s.id===source)} onClick={add}>+ Добавить на карту</button>
      <button disabled={sourceBusy||busy} onClick={()=>setSourceRefresh(v=>v+1)}>Обновить коллекцию</button>
      {!ready&&<small>Сначала загрузите карту и дождитесь её открытия.</small>}
      {disabled&&ready&&<small>Завершите настройку карты перед перемещением токенов.</small>}
    </>}
    {!master&&<small>{mine?'Управляйте выбранным персонажем на карте.':'Выберите свободного персонажа, добавленного мастером.'}</small>}
    {!choices.length&&<small>{master?'Токенов пока нет.':'Мастер ещё не добавил персонажей.'}</small>}
    {choices.map(t=><div key={t.id} className="mdnd-token-row" style={{'--team':teamColors[t.team]} as React.CSSProperties}>
      {portraits[t.id]?<img src={portraits[t.id]} alt=""/>:<span className="mdnd-token-avatar">{t.name.slice(0,1).toUpperCase()}</span>}
      <div><strong>{t.name}</strong><small>{t.cells}×{t.cells} · HP {t.hp}/{t.max_hp}</small><small>{t.kind==='creature'?teamNames[t.team]:t.claimed_by===userId&&userId?'Ваш персонаж':t.claimed_by?'Занят':'Свободен'}</small></div>
      {master?<button disabled={busy} onClick={()=>setSelected(t.id)}>{selected===t.id?'Выбран':'Настроить'}</button>:t.claimed_by===userId&&userId?<button disabled={busy} onClick={()=>void change('release',{p_token:t.id})}>Освободить</button>:<button disabled={busy||!!mine||!!t.claimed_by||!userId} onClick={()=>void change('claim',{p_token:t.id})}>{t.claimed_by?'Занят':'Выбрать'}</button>}
    </div>)}
    {master&&selectedToken&&<div className="mdnd-token-actions">
      <strong>{selectedToken.name}</strong>
      <label>Сторона<select value={selectedToken.team} disabled={busy} onChange={e=>void change('team',{p_token:selectedToken.id,p_team:e.target.value as Team})}>{Object.entries(teamNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>Текущие HP (макс. {selectedToken.max_hp})<input type="number" inputMode="numeric" value={hpInput} min={0} max={selectedToken.max_hp} onChange={e=>setHpInput(e.target.value)} disabled={busy}/></label>
      <button disabled={busy||hpInput.trim()===''||!Number.isInteger(Number(hpInput))||Number(hpInput)<0||Number(hpInput)>selectedToken.max_hp} onClick={()=>void change('hp',{p_token:selectedToken.id,p_hp:Number(hpInput)})}>Сохранить HP</button>
      {selectedToken.claimed_by&&<button disabled={busy} onClick={()=>void change('release',{p_token:selectedToken.id})}>Освободить персонажа</button>}
      <button className="vtt-danger" disabled={busy} onClick={()=>{if(window.confirm('Убрать '+selectedToken.name+' со стола? Карточка в коллекции останется.'))void change('remove',{p_token:selectedToken.id});}}>Удалить токен</button>
    </div>}
  </section>;
  return <>
    <style>{style}</style>
    {ready&&map&&origin&&<div ref={overlay} className="mdnd-tokens" aria-label="Токены на карте">
      <div className="mdnd-token-world" style={{transform:'translate('+(size.width/2+camera.x)+'px,'+(size.height/2+camera.y)+'px) scale('+camera.zoom+') rotate('+map.rotation+'deg)'}}>
        {tokens.map(t=>{
          const p=preview?.id===t.id?preview:t;
          const length=origin.cell*t.cells;
          return <button type="button" className="mdnd-token" key={t.id} data-control={control(t)?'yes':'no'} data-selected={selected===t.id?'yes':'no'}
            tabIndex={control(t)?0:-1} aria-label={t.name+', HP '+t.hp+' из '+t.max_hp}
            style={{left:origin.x+p.col*origin.cell,top:origin.y+p.row*origin.cell,width:length,height:length,'--team':teamColors[t.team],zIndex:preview?.id===t.id?2:1} as React.CSSProperties}
            onPointerDown={e=>down(e,t)} onPointerMove={move} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)}
            onKeyDown={e=>{if(!control(t)||busyRef.current)return;const delta:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};const d=delta[e.key];if(d){e.preventDefault();void change('move',{p_token:t.id,p_col:cellIndex(t.col+d[0]),p_row:cellIndex(t.row+d[1]),p_revision:t.revision});}}}>
            <span className="mdnd-token-art" style={{fontSize:length*.5}}>{portraits[t.id]?<img src={portraits[t.id]} alt="" draggable={false}/>:t.name.slice(0,1).toUpperCase()}</span>
            <span className="mdnd-token-name" style={{fontSize:clamp(length*.17,9,26)}}>{t.name}</span>
            <span className="mdnd-token-hp" style={{fontSize:clamp(length*.15,8,23)}}><i style={{width:(100*t.hp/t.max_hp)+'%'}}/><span>{t.hp}/{t.max_hp}</span></span>
          </button>;
        })}
      </div>
    </div>}
    {!panel&&(error||readError)&&<div className="mdnd-token-notice" role="alert">{error||readError}</div>}
    {panel&&createPortal(panelUi,panel)}
  </>;
}

