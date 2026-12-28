import {useEffect,useRef,useState} from 'react';
import {supabase,errorMessage} from '../services/supabase';
import {Sheet} from '../characters/Characters';
import {CreatureEditor} from '../bestiary/Bestiary';
import {normalizeData} from '../characters/characterRules';
import {normalizeCreature} from '../bestiary/creatureRules';
import type {CharacterData,SharedRoll} from '../characters/characterRules';
import type {CreatureData} from '../bestiary/creatureRules';
import '../characters/characters.css';

type SheetToken={id:string;kind:'character'|'creature';name:string;hp:number;max_hp:number;ac:number;speed:number;revision:number};
type Snapshot={name:string;data:unknown;revision:number};
const color=(key:string,fallback:string)=>{try{const v=localStorage.getItem(key);return v&&/^#[a-f0-9]{6}$/i.test(v)?v:fallback;}catch{return fallback;}};
export default function TokenSheet({sessionId,token,allowed,disabled,onDirty,onSaved}:{sessionId:string;token:SheetToken;allowed:boolean;disabled:boolean;onDirty:(dirty:boolean)=>void;onSaved:()=>void}){
 const [base,setBase]=useState<Snapshot|null>(null);
 const [name,setName]=useState('');
 const [data,setData]=useState<CharacterData|CreatureData|null>(null);
 const [dirty,setDirty]=useState(false);
 const [busy,setBusy]=useState(false);
 const [imageBusy,setImageBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [reload,setReload]=useState(0);
 const [rolling,setRolling]=useState(false);
 const [checkSense,setCheckSense]=useState('auto');
 const alive=useRef(true);
 const rollingRef=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;onDirty(false);};},[onDirty]);
 useEffect(()=>{onDirty(dirty);},[dirty,onDirty]);
 useEffect(()=>{
   if(!allowed||dirty||busy)return;
   let stopped=false;
   void supabase.rpc('vtt2_get_token_sheet',{p_session:sessionId,p_token:token.id}).then(({data:row,error})=>{
     if(stopped)return;
     if(error){setError(errorMessage(error));return;}
     const snap=(Array.isArray(row)?row[0]:row) as Snapshot;
     setBase(snap);setName(snap.name);setData(token.kind==='character'?normalizeData(snap.data):normalizeCreature(snap.data));setError('');
   });
   return()=>{stopped=true;};
 },[allowed,dirty,busy,sessionId,token.id,token.kind,token.revision,reload]);
 function editCharacter(fn:(d:CharacterData)=>CharacterData){setData(old=>old?fn(old as CharacterData):null);setDirty(true);setNotice('');}
 function editCreature(fn:(d:CreatureData)=>CreatureData){setData(old=>old?fn(old as CreatureData):null);setDirty(true);setNotice('');}
 async function save(){
   if(!data||!base||busy||!allowed)return;
   setBusy(true);setError('');setNotice('');
   try{
     const {error}=await supabase.rpc('vtt2_save_token_sheet',{p_session:sessionId,p_token:token.id,p_name:name,p_data:data,p_revision:base.revision});
     if(error)throw error;
     if(alive.current){setDirty(false);setNotice('Лист сохранён для этого токена.');onSaved();}
   }catch(e){if(alive.current)setError(errorMessage(e));}finally{if(alive.current)setBusy(false);}
 }
 const sharedRoll:SharedRoll=async(label,formula,bonus,mode='normal')=>{
   if(disabled||busy||rollingRef.current)throw new Error('Дождитесь предыдущего действия.');
   if(dirty)throw new Error('Сначала сохраните изменения листа.');
   rollingRef.current=true;setRolling(true);
   try{
     const {data,error}=await supabase.rpc('vtt2_sheet_roll',{p_session:sessionId,p_token:token.id,p_label:label,p_formula:formula,p_bonus:bonus,p_mode:mode,p_die:color('mdnd-die-color','#6856a0'),p_number:color('mdnd-die-number','#ffffff'),p_sense:checkSense});
     if(error)throw error;
     return data;
   }finally{rollingRef.current=false;if(alive.current)setRolling(false);}
 };
 if(!allowed)return <div className="vtt-sheet-summary"><strong>{token.name}</strong><span>HP {token.hp}/{token.max_hp} · КД {token.ac} · {token.speed} фт</span><small>Полный лист доступен мастеру и игроку этого персонажа.</small></div>;
 if(!data||!base)return <section><small>{error||'Загрузка листа…'}</small>{error&&<button onClick={()=>setReload(n=>n+1)}>Повторить</button>}</section>;
 return <div className="ch-screen vtt-token-sheet">
  <div className="vtt-sheet-save"><button className="primary" disabled={!dirty||busy||imageBusy||rolling||disabled} onClick={()=>void save()}>{busy?'Сохранение…':'Сохранить лист'}</button><button disabled={!dirty||busy||imageBusy||rolling} onClick={()=>{setDirty(false);setReload(n=>n+1);setNotice('Изменения отменены.');}}>Отменить</button></div>
  {dirty&&<small>Есть несохранённые изменения. Сохраните их перед броском и боевым действием.</small>}
  {error&&<p className="notice" role="alert">{error}</p>}{notice&&<small role="status">{notice}</small>}
  <label>Тип проверки <select value={checkSense} onChange={e=>setCheckSense(e.target.value)}><option value="auto">Авто</option><option value="sight">Зрение</option><option value="hearing">Слух</option><option value="other">Другое</option></select></label>
  <small>Авто: Внимательность — зрение, остальные — обычные проверки. Не меняет атаки и спасброски.</small>
  {data.maxHp!==token.max_hp&&<small>Действующий максимум HP: {token.max_hp}. В листе указан исходный максимум.</small>}
  {token.kind==='character'?<Sheet draft={{id:token.id,name,data:data as CharacterData}} editData={editCharacter} setName={v=>{setName(v);setDirty(true);}} busy={busy||rolling||disabled} setImageBusy={setImageBusy} sharedRoll={sharedRoll} tableMode/>:<CreatureEditor draft={{id:token.id,name,data:data as CreatureData}} editData={editCreature} setName={v=>{setName(v);setDirty(true);}} busy={busy||rolling||disabled} setImageBusy={setImageBusy} sharedRoll={sharedRoll} tableMode/>}
 </div>;
}
