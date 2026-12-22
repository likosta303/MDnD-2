import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase, errorMessage } from '../services/supabase';
import { mesh, seeded, landing, bounce, rotate, axisAngle, qmul, slerp, dot, unit } from './diceGeometry';
import type { Sides, V, Q, Face } from './diceGeometry';

const TYPES: Sides[]=[4,6,8,10,12,20];
const ANIMATION=2200, RESULT_TIME=3000;
const SIZE:Record<Sides,number>={4:.94,6:.88,8:1,10:1,12:1.03,20:1.07};
type Roll={id:string;session_id:string;roller_name:string;sides:Sides;dice_count:number;modifier:number;results:number[];total:number;die_color:string;number_color:string;created_at:string};
type Props={sessionId:string;panel:HTMLDivElement|null;onOpenDrawer:()=>void;leaving:boolean};
const fields='id,session_id,roller_name,sides,dice_count,modifier,results,total,die_color,number_color,created_at';
const hex=(x:unknown,fallback:string)=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x)?x:fallback;
const sign=(n:number)=>n===0?'':n>0?' + '+n:' − '+Math.abs(n);
const formula=(r:Roll)=>r.dice_count+'d'+r.sides+sign(r.modifier);
const detail=(r:Roll)=>r.results.join(' + ')+sign(r.modifier);
function parse(raw:unknown,sessionId:string):Roll|null{
  if(!raw||typeof raw!=='object')return null;
  const r=raw as Record<string,unknown>,sides=Number(r.sides) as Sides,count=Number(r.dice_count),mod=Number(r.modifier);
  if(typeof r.id!=='string'||r.session_id!==sessionId||!TYPES.includes(sides)||!Number.isInteger(count)||count<1||count>8||
    !Number.isInteger(mod)||mod< -99||mod>99||!Array.isArray(r.results)||r.results.length!==count)return null;
  const results=r.results.map(Number);
  if(results.some(v=>!Number.isInteger(v)||v<1||v>sides))return null;
  const total=results.reduce((a,b)=>a+b,mod);
  if(total!==Number(r.total)||typeof r.created_at!=='string'||!Number.isFinite(Date.parse(r.created_at)))return null;
  return {id:r.id,session_id:sessionId,roller_name:String(r.roller_name??'Игрок').slice(0,100),sides,dice_count:count,modifier:mod,results,total,
    die_color:hex(r.die_color,'#6856a0'),number_color:hex(r.number_color,'#ffffff'),created_at:r.created_at};
}
function colorShade(hexColor:string,intensity:number){
  const n=parseInt(hexColor.slice(1),16);
  const component=(shift:number)=>Math.min(255,Math.round(((n>>shift)&255)*intensity+Math.max(0,intensity-.8)*38));
  return 'rgb('+component(16)+','+component(8)+','+component(0)+')';
}
const VIEW:V=unit([0,.43,1]),LIGHT:V=unit([-.45,-.35,1]);
const SIN=VIEW[1],COS=VIEW[2];
const smooth=(t:number)=>t*t*(3-2*t);
type Motion={a:Q;axis:V;spins:number;end:Q;startX:number;startY:number;curve:number};
function motion(roll:Roll):Motion[]{
  const random=seeded(roll.id);
  return roll.results.map(value=>{
    const axis=unit([random()*2-1,random()*2-1,.2+random()]);
    const a=axisAngle(unit([random()-.5,random()-.5,random()-.5]),random()*Math.PI*2);
    return {a,axis,spins:Math.PI*(5+random()*5),end:landing(roll.sides,value,(random()-.5)*Math.PI*2),
      startX:.15+random()*.7,startY:.26+random()*.49,curve:(random()-.5)*1.3};
  });
}
type Projected={x:number;y:number};
function drawFace(ctx:CanvasRenderingContext2D,face:Face,vertices:V[],normal:V,center:V,right:V,down:V,project:(v:V)=>Projected,
                  r:number,dieColor:string,numberColor:string){
  const points=face.indices.map(i=>project(vertices[i]));
  ctx.beginPath();ctx.moveTo(points[0].x,points[0].y);for(const p of points.slice(1))ctx.lineTo(p.x,p.y);ctx.closePath();
  const brightness=.45+Math.max(0,dot(normal,LIGHT))*.71;
  ctx.fillStyle=colorShade(dieColor,brightness);ctx.fill();
  ctx.lineWidth=Math.max(.8,r*.018);ctx.strokeStyle=colorShade(dieColor,.37);ctx.stroke();
  if(dot(normal,VIEW)<.12)return;
  // Numerals are attached to the face tangent plane, not billboarded at the camera.
  const p=project(center),size=face.radius*1.38*r/100;
  ctx.save();
  ctx.translate(p.x,p.y);
  ctx.transform(right[0]*size,(right[1]*COS-right[2]*SIN)*size,down[0]*size,(down[1]*COS-down[2]*SIN)*size,0,0);
  ctx.font='bold 100px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=numberColor;
  ctx.fillText(String(face.value),0,4,155);
  ctx.restore();
}

function DiceCanvas({roll,reduced}:{roll:Roll;reduced:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const el=canvas.current;if(!el)return;
    const ctx=el.getContext('2d');if(!ctx)return;
    const solid=mesh(roll.sides),moves=motion(roll),start=performance.now();
    let frame=0,stopped=false,lastT=0;
    function draw(t:number){
      if(!el||!ctx)return;
      lastT=t;const width=el.clientWidth,height=el.clientHeight;if(!width||!height)return;
      const dpr=Math.min(window.devicePixelRatio||1,1.75);
      const pw=Math.round(width*dpr),ph=Math.round(height*dpr);
      if(el.width!==pw)el.width=pw;if(el.height!==ph)el.height=ph;
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
      const cols=Math.min(roll.dice_count,width<500?3:4),rows=Math.ceil(roll.dice_count/cols);
      const radius=Math.max(12,Math.min(59,width/(cols*3.25),height/(rows*3.8)))*SIZE[roll.sides],spacing=radius*2.43;
      const objects=moves.map((m,i)=>{
        const row=Math.floor(i/cols),inRow=Math.min(cols,roll.dice_count-row*cols),col=i%cols;
        const endX=width/2+(col-(inRow-1)/2)*spacing,endY=height*.47+(row-(rows-1)/2)*spacing*.87;
        const progress=1-(1-t)**3;
        const x=(m.startX*width)+(endX-m.startX*width)*progress+Math.sin(Math.PI*t)*m.curve*radius;
        const y=(m.startY*height)+(endY-m.startY*height)*progress;
        const velocity=1-(1-t)**1.6;
        const spin=qmul(axisAngle(m.axis,m.spins*velocity),m.a);
        const settle=smooth(Math.max(0,Math.min(1,(t-.62)/.38)));
        const q=slerp(spin,m.end,settle);
        const verts=solid.vertices.map(v=>rotate(v,q));
        const above=-Math.min(...verts.map(v=>v[2])),lift=bounce(t);
        return {x,y,q,verts,above,lift};
      }).sort((a,b)=>a.y-b.y);
      for(const d of objects){
        ctx.save();ctx.globalAlpha=.35/(1+d.lift*.7);ctx.fillStyle='#000';ctx.beginPath();
        ctx.ellipse(d.x,d.y,radius*(.75+.12*d.lift),radius*(.29+.05*d.lift),0,0,Math.PI*2);ctx.fill();ctx.restore();
      }
      for(const d of objects){
        const p=(v:V):Projected=>({x:d.x+v[0]*radius,y:d.y+(v[1]*COS-(v[2]+d.above+d.lift)*SIN)*radius});
        const visible=solid.faces.map(f=>({f,n:rotate(f.normal,d.q),c:rotate(f.center,d.q),right:rotate(f.right,d.q),down:rotate(f.up,d.q)}))
          .filter(f=>dot(f.n,VIEW)>0).sort((a,b)=>dot(a.c,VIEW)-dot(b.c,VIEW));
        for(const face of visible)drawFace(ctx,face.f,d.verts,face.n,face.c,face.right,face.down,p,radius,roll.die_color,roll.number_color);
      }
    }
    function tick(now:number){
      if(stopped)return;const t=reduced?1:Math.min(1,(now-start)/ANIMATION);
      draw(t);if(t<1)frame=requestAnimationFrame(tick);
    }
    const observer=new ResizeObserver(()=>draw(lastT));
    observer.observe(el);frame=requestAnimationFrame(tick);
    return()=>{stopped=true;observer.disconnect();cancelAnimationFrame(frame);};
  },[roll,reduced]);
  return <canvas className="mdnd-dice-canvas" ref={canvas} aria-hidden="true"/>;
}

const css=`
.mdnd-dice-canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:8}
.mdnd-dice-result{position:absolute;z-index:9;top:50%;left:50%;transform:translate(-50%,-50%);max-width:min(88vw,360px);min-width:150px;padding:14px 22px;background:#211c29ef;border:1px solid #c4a97c;border-radius:13px;color:#f2e7d6;text-align:center;box-shadow:0 8px 35px #0009;display:grid;gap:5px;pointer-events:none}
.mdnd-dice-result strong{font:700 clamp(35px,9vw,54px) Georgia,serif;color:#ecd29f}
.mdnd-dice-result small{color:#cbbfcf;overflow-wrap:anywhere}
.mdnd-dice-quick{position:absolute;z-index:3;left:50%;bottom:calc(70px + env(safe-area-inset-bottom));transform:translateX(-50%);width:max-content;max-width:calc(100% - 18px);background:#211e27e8;border:1px solid #554758;border-radius:12px;padding:6px;display:grid;gap:5px;box-shadow:0 4px 20px #0005}
.mdnd-dice-quickhead{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:#e4cb9d;padding-left:5px}
.vtt-table .mdnd-dice-quickhead button{font-size:11px;min-height:24px;padding:4px 8px}
.mdnd-dice-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px}
.vtt-table .mdnd-dice-grid button{font-size:13px;font-weight:600;padding:6px;min-width:0;min-height:39px;color:#e8d4b1;border-color:#756041;background:#332b39}
.mdnd-dice-panel .mdnd-dice-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
.mdnd-dice-panel label{display:grid;gap:4px;color:#d4c9da;font-size:13px}
.mdnd-dice-panel input{padding:7px;min-width:0;width:100%}
.mdnd-dice-panel input[type=color]{height:38px;padding:3px;cursor:pointer}
.mdnd-dice-pair{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mdnd-dice-log{display:grid;gap:6px;max-height:410px;overflow:auto}
.mdnd-dice-logarticle{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px;align-items:center;padding:8px;border:1px solid #4b4051;border-radius:8px;background:#2b2531}
.mdnd-dice-logarticle small,.mdnd-dice-logarticle span{display:block;overflow-wrap:anywhere}
.mdnd-dice-logarticle b{font-size:20px;color:#e5c78d}
.mdnd-dice-error{position:absolute;z-index:6;bottom:calc(160px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);padding:8px 12px;border:1px solid #a26d82;background:#382b3b;border-radius:9px;max-width:90vw;color:#ffd5e2;font-size:12px;pointer-events:none}
@media(max-width:350px){.vtt-table .mdnd-dice-grid button{font-size:12px;padding:5px}}
`;
function initialColor(key:string,fallback:string){try{return hex(localStorage.getItem(key),fallback);}catch{return fallback;}}

export default function Dice({sessionId,panel,onOpenDrawer,leaving}:Props){
  const [rolls,setRolls]=useState<Roll[]>([]);
  const [active,setActive]=useState<Roll|null>(null);
  const [result,setResult]=useState(false);
  const [count,setCount]=useState('1'),[modifier,setModifier]=useState('0');
  const [dieColor,setDieColor]=useState(()=>initialColor('mdnd-die-color','#6856a0'));
  const [numberColor,setNumberColor]=useState(()=>initialColor('mdnd-die-number','#ffffff'));
  const [ready,setReady]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [reduced,setReduced]=useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const seen=useRef(new Set<string>()),queue=useRef<Roll[]>([]),activeRef=useRef<Roll|null>(null);
  const alive=useRef(true),initialized=useRef(false),reading=useRef(false),sending=useRef(false);

  const playNext=useCallback(()=>{
    const next=queue.current.shift()??null;activeRef.current=next;setResult(false);setActive(next);
  },[]);
  const ingest=useCallback((values:unknown[],animate:boolean,onlyRecent=false)=>{
    if(!alive.current)return;
    const parsed=values.map(v=>parse(v,sessionId)).filter((v):v is Roll=>v!==null).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at)||a.id.localeCompare(b.id));
    for(const roll of parsed){
      if(seen.current.has(roll.id))continue;
      seen.current.add(roll.id);
      if(animate&&(!onlyRecent||Math.abs(Date.now()-Date.parse(roll.created_at))<30000))queue.current.push(roll);
    }
    if(seen.current.size>1000)seen.current=new Set([...seen.current].slice(-500));
    // Keep a bounded animation queue; all server results remain in the journal.
    if(queue.current.length>10)queue.current=queue.current.slice(-10);
    if(!activeRef.current&&queue.current.length)playNext();
    setRolls(old=>{
      const all=new Map(old.map(v=>[v.id,v]));for(const r of parsed)all.set(r.id,r);
      return [...all.values()].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id.localeCompare(a.id)).slice(0,50);
    });
  },[sessionId,playNext]);
  const refresh=useCallback(async()=>{
    if(reading.current||!alive.current)return;
    reading.current=true;
    try{
      const {data,error}=await supabase.from('vtt_dice_rolls').select(fields).eq('session_id',sessionId).order('created_at',{ascending:false}).limit(50);
      if(error)throw error;
      if(!alive.current)return;
      ingest(data??[],initialized.current,true);
      initialized.current=true;setReady(true);setError('');
    }catch(e){if(alive.current)setError(errorMessage(e));}
    finally{reading.current=false;}
  },[sessionId,ingest]);
  useEffect(()=>{
    alive.current=true;void refresh();
    const channel=supabase.channel('dice-'+sessionId+'-'+crypto.randomUUID())
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'vtt_dice_rolls',filter:'session_id=eq.'+sessionId},p=>ingest([p.new],true))
      .subscribe(status=>{if(status==='SUBSCRIBED')void refresh();});
    const timer=window.setInterval(()=>{if(!document.hidden)void refresh();},3000);
    const resume=()=>{if(!document.hidden)void refresh();};
    document.addEventListener('visibilitychange',resume);
    return()=>{alive.current=false;window.clearInterval(timer);document.removeEventListener('visibilitychange',resume);void supabase.removeChannel(channel);};
  },[sessionId,ingest,refresh]);
  useEffect(()=>{
    const media=window.matchMedia('(prefers-reduced-motion: reduce)');const change=()=>setReduced(media.matches);
    media.addEventListener?.('change',change);return()=>media.removeEventListener?.('change',change);
  },[]);
  useEffect(()=>{
    if(!active)return;
    const delay=reduced?0:ANIMATION;
    const show=window.setTimeout(()=>setResult(true),delay);
    const finish=window.setTimeout(playNext,delay+RESULT_TIME);
    return()=>{window.clearTimeout(show);window.clearTimeout(finish);};
  },[active,reduced,playNext]);
  useEffect(()=>{try{localStorage.setItem('mdnd-die-color',dieColor);localStorage.setItem('mdnd-die-number',numberColor);}catch{}},[dieColor,numberColor]);

  const n=Number(count),m=modifier.trim()===''?0:Number(modifier);
  const valid=count.trim()!==''&&Number.isInteger(n)&&n>=1&&n<=8&&Number.isInteger(m)&&m>=-99&&m<=99;
  async function roll(sides:Sides){
    if(!valid||sending.current||leaving||!ready)return;
    sending.current=true;setBusy(true);setError('');
    try{
      const {data,error}=await supabase.rpc('vtt2_roll_dice',{p_session:sessionId,p_sides:sides,p_count:n,p_modifier:m,p_die_color:dieColor,p_number_color:numberColor});
      if(error)throw error;
      if(!alive.current)return;
      const rows=Array.isArray(data)?data:[data];
      if(!rows.some(r=>parse(r,sessionId)))throw new Error('Сервер не подтвердил бросок.');
      ingest(rows,true);
    }catch(e){if(alive.current)setError(errorMessage(e));}
    finally{sending.current=false;if(alive.current)setBusy(false);}
  }
  const buttons=<div className="mdnd-dice-grid">{TYPES.map(s=><button type="button" key={s} disabled={!ready||!valid||busy||leaving} onClick={()=>void roll(s)}>d{s}</button>)}</div>;
  const history=<div className="mdnd-dice-log" aria-label="Журнал бросков">{rolls.length?rolls.map(r=><article className="mdnd-dice-logarticle" key={r.id}><div>
    <strong>{r.roller_name} · {formula(r)}</strong><small>{detail(r)}</small><small>{new Date(r.created_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})}</small>
    </div><b>{r.total}</b></article>):<small>Бросков пока нет.</small>}</div>;
  return <>
    <style>{css}</style>
    {active&&<DiceCanvas key={active.id} roll={active} reduced={reduced}/>}
    {result&&active&&<div className="mdnd-dice-result" role="status" aria-live="polite">
      <small>{active.roller_name} · {formula(active)}</small>
      <strong>{active.total}</strong><span>{detail(active)}</span>
      {active.sides===4&&<small>d4 — нижняя грань</small>}
    </div>}
    {panel?createPortal(<section className="mdnd-dice-panel">
      <h3>Игральные кубики</h3>
      <div className="mdnd-dice-pair"><label>Количество<input type="number" inputMode="numeric" min={1} max={8} value={count} onChange={e=>setCount(e.target.value)}/></label>
        <label>Модификатор<input type="number" min={-99} max={99} value={modifier} onChange={e=>setModifier(e.target.value)}/></label></div>
      <div className="mdnd-dice-pair"><label>Цвет кубика<input type="color" value={dieColor} onChange={e=>setDieColor(e.target.value)}/></label><label>Цвет цифр<input type="color" value={numberColor} onChange={e=>setNumberColor(e.target.value)}/></label></div>
      {buttons}
      {!valid&&<small>Количество 1–8, модификатор от −99 до +99.</small>}
      {error&&<small role="alert">{error}</small>}
      <h3>Журнал бросков</h3>{history}
    </section>,panel):<div className="mdnd-dice-quick">
      <div className="mdnd-dice-quickhead"><span>{valid?n+' куб. '+(m?sign(m):''):'Проверьте настройки'}</span><button type="button" onClick={onOpenDrawer}>Журнал / настройки</button></div>
      {buttons}
    </div>}
    {!panel&&error&&<div className="mdnd-dice-error" role="alert">{error}</div>}
  </>;
}
