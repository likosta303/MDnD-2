import { AreaFields } from '../characters/AreaFields';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { supabase, errorMessage } from '../services/supabase';
import { ABILITIES, SKILLS, SIZES, bounded, modifier, signed, uid, d20Roll, damageRoll } from '../characters/characterRules';
import type { Ability, DiceResult, RollMode } from '../characters/characterRules';
import { ACTION_KINDS, CR_OPTIONS, CREATURE_TYPES, DAMAGE_TYPES, crNumber, crProficiency, creatureXP, creatureSave, creatureSkill, creatureSpellAttack, creatureSpellDC, defaultCreature, normalizeCreature, newAction, newDamage, newCreatureSpell, actionDamage, rechargeThreshold } from './creatureRules';
import type { ActionKind, CreatureAction, CreatureData, CreatureSpell, Damage, Resolution, SkillRank } from './creatureRules';
import '../characters/characters.css';

type Row={id:string;name:string;data:unknown;updated_at:string};
type Draft={id:string|null;name:string;data:CreatureData};
type DataEdit=(fn:(d:CreatureData)=>CreatureData)=>void;

function Field({label,children}:{label:string;children:ReactNode}){return <label className="ch-field"><span>{label}</span>{children}</label>;}
function TextField({label,value,change,max=100,placeholder}:{label:string;value:string;change:(v:string)=>void;max?:number;placeholder?:string}){
  return <Field label={label}><input value={value} maxLength={max} placeholder={placeholder} onChange={e=>change(e.target.value)}/></Field>;
}
function Num({label,value,change,min=0,max=9999}:{label:string;value:number;change:(v:number)=>void;min?:number;max?:number}){
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState(String(value));
  function update(raw:string){
    setDraft(raw);if(raw.trim()==='')return;
    const n=Number(raw);if(Number.isInteger(n)&&n>=min&&n<=max&&n!==value)change(n);
  }
  function finish(raw:string){
    setEditing(false);if(raw.trim()==='')return;
    const n=Number(raw);if(Number.isFinite(n)){const next=bounded(n,min,max);if(next!==value)change(next);}
  }
  return <Field label={label}><input type="number" inputMode={min<0?'decimal':'numeric'} value={editing?draft:String(value)} min={min} max={max} step={1} onFocus={()=>{setDraft(String(value));setEditing(true);}} onChange={e=>update(e.target.value)} onBlur={e=>finish(e.currentTarget.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}}}/></Field>;
}
function Area({label,value,change,max=3000}:{label:string;value:string;change:(v:string)=>void;max?:number}){
  return <Field label={label}><textarea value={value} rows={3} maxLength={max} onChange={e=>change(e.target.value)}/></Field>;
}
function Check({label,checked,change}:{label:string;checked:boolean;change:(v:boolean)=>void}){
  return <label className="ch-check"><input type="checkbox" checked={checked} onChange={e=>change(e.target.checked)}/><span>{label}</span></label>;
}
function AbilitySelect({label,value,change}:{label:string;value:Ability;change:(v:Ability)=>void}){
  return <Field label={label}><select value={value} onChange={e=>change(e.target.value as Ability)}>{ABILITIES.map(a=><option key={a.key} value={a.key}>{a.name}</option>)}</select></Field>;
}
function Block({title,extra,children}:{title:string;extra?:ReactNode;children:ReactNode}){
  return <section className="ch-block"><div className="ch-heading"><h3>{title}</h3>{extra}</div>{children}</section>;
}
function Portrait({src,name}:{src:string;name:string}){
  return <div className="ch-avatar" style={{position:'relative'}}>{src?<img src={src} alt={name?'Портрет '+name:'Портрет существа'} style={{position:'absolute',inset:0,display:'block',width:'100%',height:'100%',objectFit:'cover',objectPosition:'center'}}/>:<span aria-hidden="true">{name.trim().slice(0,1).toUpperCase()||'✧'}</span>}</div>;
}
async function loadPortrait(file:File):Promise<string>{
  if(!/^image\/(png|jpeg|webp)$/.test(file.type))throw new Error('Выберите PNG, JPG или WebP.');
  if(file.size>8*1024*1024)throw new Error('Максимальный размер файла — 8 МБ.');
  const url=URL.createObjectURL(file);
  try{
    const img=new Image();img.src=url;await img.decode();
    if(!img.naturalWidth||!img.naturalHeight)throw new Error('Не удалось прочитать изображение.');
    const canvas=document.createElement('canvas');canvas.width=canvas.height=320;
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Не удалось обработать изображение.');
    ctx.fillStyle='#24212a';ctx.fillRect(0,0,320,320);ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    const side=Math.min(img.naturalWidth,img.naturalHeight);
    ctx.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,320,320);
    let data=canvas.toDataURL('image/jpeg',0.85);
    if(data.length>220000)data=canvas.toDataURL('image/jpeg',0.55);
    if(data.length>220000)throw new Error('Не удалось уменьшить изображение.');
    return data;
  }finally{URL.revokeObjectURL(url);}
}

export function Bestiary({userId,onDirtyChange}:{userId:string;onDirtyChange:(v:boolean)=>void}){
  const [rows,setRows]=useState<Row[]>([]);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [dirty,setDirty]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [imageBusy,setImageBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [query,setQuery]=useState('');
  const [typeFilter,setTypeFilter]=useState('');
  const [sort,setSort]=useState('name');
  const live=useRef(true),sequence=useRef(0),locking=useRef(false);

  const load=useCallback(async()=>{
    const request=++sequence.current;setLoading(true);
    try{
      const {data,error}=await supabase.from('vtt_creatures').select('id,name,data,updated_at').eq('owner_id',userId).order('updated_at',{ascending:false});
      if(error)throw error;
      if(live.current&&sequence.current===request){setRows((data??[]) as Row[]);setNotice('');}
    }catch(e){if(live.current&&sequence.current===request)setNotice('Ошибка загрузки бестиария: '+errorMessage(e));}
    finally{if(live.current&&sequence.current===request)setLoading(false);}
  },[userId]);
  useEffect(()=>{live.current=true;void load();return()=>{live.current=false;sequence.current++;};},[load]);
  useEffect(()=>{onDirtyChange(dirty);return()=>onDirtyChange(false);},[dirty,onDirtyChange]);
  useEffect(()=>{if(!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);

  const creatures=useMemo(()=>rows.map(row=>({...row,sheet:normalizeCreature(row.data)})),[rows]);
  const filtered=useMemo(()=>{
    const needle=query.trim().toLocaleLowerCase('ru');
    const list=creatures.filter(r=>(!typeFilter||r.sheet.type===typeFilter)&&(!needle||[r.name,r.sheet.type,r.sheet.subtype].some(v=>v.toLocaleLowerCase('ru').includes(needle))));
    const byName=(a:typeof list[number],b:typeof list[number])=>a.name.localeCompare(b.name,'ru');
    return list.sort((a,b)=>{
      if(sort==='cr-up')return crNumber(a.sheet.cr)-crNumber(b.sheet.cr)||byName(a,b);
      if(sort==='cr-down')return crNumber(b.sheet.cr)-crNumber(a.sheet.cr)||byName(a,b);
      if(sort==='type')return a.sheet.type.localeCompare(b.sheet.type,'ru')||byName(a,b);
      if(sort==='name-down')return byName(b,a);
      return byName(a,b);
    });
  },[creatures,query,typeFilter,sort]);

  function open(row?:Row){setNotice('');setDirty(false);setImageBusy(false);setDraft(row?{id:row.id,name:row.name,data:normalizeCreature(row.data)}:{id:null,name:'',data:defaultCreature()});}
  function editData(fn:(d:CreatureData)=>CreatureData){setDraft(old=>old?{...old,data:fn(old.data)}:null);setDirty(true);}
  function close(){if(dirty&&!window.confirm('Закрыть существо без сохранения изменений?'))return;setDraft(null);setDirty(false);setNotice('');setImageBusy(false);}
  async function save(){
    if(!draft||locking.current||imageBusy)return;
    const name=draft.name.trim();
    if(!name||name.length>100){setNotice('Введите имя существа (1–100 символов).');return;}
    const data=normalizeCreature(draft.data);
    if(new Blob([JSON.stringify(data)]).size>700000){setNotice('Карточка слишком большая. Сократите описания или изображение.');return;}
    locking.current=true;setBusy(true);setNotice('');
    try{
      const request=draft.id?supabase.from('vtt_creatures').update({name,data}).eq('id',draft.id).eq('owner_id',userId):supabase.from('vtt_creatures').insert({owner_id:userId,name,data});
      const result=await request.select('id,name,data,updated_at').single();
      if(result.error)throw result.error;
      const row=result.data as Row;
      if(live.current){setRows(old=>[row,...old.filter(r=>r.id!==row.id)]);setDraft({id:row.id,name:row.name,data:normalizeCreature(row.data)});setDirty(false);setNotice('Существо сохранено.');}
    }catch(e){if(live.current)setNotice('Не удалось сохранить: '+errorMessage(e));}
    finally{locking.current=false;if(live.current)setBusy(false);}
  }
  async function remove(row:Row){
    if(locking.current||!window.confirm('Удалить существо «'+row.name+'»?'))return;
    locking.current=true;setBusy(true);setNotice('');
    try{
      const {data,error}=await supabase.from('vtt_creatures').delete().eq('id',row.id).eq('owner_id',userId).select('id');
      if(error)throw error;if(!data?.length)throw new Error('Существо не найдено или нет права на удаление.');
      if(live.current)setRows(old=>old.filter(r=>r.id!==row.id));
    }catch(e){if(live.current)setNotice('Не удалось удалить: '+errorMessage(e));}
    finally{locking.current=false;if(live.current)setBusy(false);}
  }

  return <section className="ch-screen">
    {draft?<div className="ch-heading ch-top"><button className="secondary" onClick={close} disabled={busy||imageBusy}>← Бестиарий</button><span className="ch-muted">{dirty?'Есть несохранённые изменения':draft.id?'Карточка существа':'Новое существо'}</span><button disabled={busy||imageBusy} onClick={()=>void save()}>{busy?'Сохранение…':'Сохранить'}</button></div>:<div className="ch-heading ch-top"><h1>Бестиарий</h1><button onClick={()=>open()} disabled={busy||loading}>+ Создать существо</button></div>}
    {notice&&<p role="status" className={notice==='Существо сохранено.'?'ch-success':'notice'}>{notice}</p>}
    {draft?<CreatureEditor key={draft.id??'new'} draft={draft} editData={editData} setName={name=>{setDraft(old=>old?{...old,name}:null);setDirty(true);}} busy={busy} setImageBusy={setImageBusy}/>:<>
      <div className="ch-heading ch-list-tools"><input value={query} placeholder="Поиск по имени или виду" aria-label="Поиск существ" onChange={e=>setQuery(e.target.value)}/><button className="secondary" disabled={busy||loading} onClick={()=>void load()}>Обновить</button></div>
      <div className="ch-fields two">
        <Field label="Вид"><select value={typeFilter} onChange={e=>setTypeFilter(e.target.value)}><option value="">Все виды</option>{CREATURE_TYPES.map(t=><option key={t}>{t}</option>)}</select></Field>
        <Field label="Сортировать"><select value={sort} onChange={e=>setSort(e.target.value)}><option value="name">Имя (А–Я)</option><option value="name-down">Имя (Я–А)</option><option value="cr-up">Опасность ↑</option><option value="cr-down">Опасность ↓</option><option value="type">Вид (А–Я)</option></select></Field>
      </div>
      <p className="ch-muted" role="status">{loading?'Загрузка…':'Существ: '+filtered.length+' / '+rows.length}</p>
      {!loading&&<div className="ch-list">{filtered.map(row=>{
        const d=row.sheet;
        return <article className="ch-card" key={row.id}>
          <div className="ch-card-id"><Portrait src={d.portrait} name={row.name}/><div><h2>{row.name}</h2><p className="ch-muted">{d.size} · {d.type}{d.subtype?' ('+d.subtype+')':''}</p><p>CR {d.cr} · {creatureXP(d)} XP</p><p>HP {d.maxHp} · КД {d.ac}</p></div></div>
          <div className="ch-actions"><button disabled={busy} onClick={()=>open(row)}>Открыть</button><button className="danger" disabled={busy} onClick={()=>void remove(row)}>Удалить</button></div>
        </article>;
      })}</div>}
      {!loading&&!notice&&rows.length===0&&<div className="ch-block ch-empty">Бестиарий пока пуст. Добавьте первое существо.</div>}
      {!loading&&rows.length>0&&filtered.length===0&&<p className="ch-muted">Ничего не найдено.</p>}
    </>}
  </section>;
}

const TABS=[['main','Характеристики'],['skills','Навыки'],['actions','Действия'],['magic','Магия'],['notes','Описание']] as const;
type Tab=typeof TABS[number][0];
export function CreatureEditor({draft,editData,setName,busy,setImageBusy,sharedRoll,tableMode=false}:{draft:Draft;editData:DataEdit;setName:(v:string)=>void;busy:boolean;setImageBusy:(v:boolean)=>void;sharedRoll?:import('../characters/characterRules').SharedRoll;tableMode?:boolean}){
  const d=draft.data;
  const [tab,setTab]=useState<Tab>('main');
  const [mode,setMode]=useState<RollMode>('normal');
  const [rolls,setRolls]=useState<DiceResult[]>([]);
  const [message,setMessage]=useState('');
  const [flash,setFlash]=useState(false);
  const [working,setWorking]=useState(false);
  const [actionKind,setActionKind]=useState<ActionKind>('action');
  const live=useRef(true);
  useEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
  const lastId=rolls[0]?.id;
  useEffect(()=>{if(!lastId&&!message){setFlash(false);return;}setFlash(true);const id=window.setTimeout(()=>setFlash(false),message?5500:3000);return()=>window.clearTimeout(id);},[lastId,message]);
  const set=<K extends keyof CreatureData>(key:K,value:CreatureData[K])=>editData(old=>({...old,[key]:value}));
  function roll(r:DiceResult){setMessage('');setRolls(old=>[r,...old].slice(0,12));}
  function check(label:string,bonus:number){if(sharedRoll)void sharedRoll(label,'1d20',bonus,mode).then(roll).catch(error);else roll(d20Roll(label,bonus,mode));}
  function error(e:unknown){setMessage(errorMessage(e));setFlash(true);}
  function patchAction(id:string,patch:Partial<CreatureAction>){editData(old=>({...old,actions:old.actions.map(a=>a.id===id?{...a,...patch}:a)}));}
  function patchDamage(actionId:string,id:string,patch:Partial<Damage>){editData(old=>({...old,actions:old.actions.map(a=>a.id===actionId?{...a,damages:a.damages.map(v=>v.id===id?{...v,...patch}:v)}:a)}));}
  function patchSpell(id:string,patch:Partial<CreatureSpell>){editData(old=>({...old,spells:old.spells.map(s=>s.id===id?{...s,...patch}:s)}));}
  async function chooseImage(file?:File){if(!file)return;setWorking(true);setImageBusy(true);setMessage('');try{const portrait=await loadPortrait(file);if(live.current)set('portrait',portrait);}catch(e){if(live.current)error(e);}finally{if(live.current){setWorking(false);setImageBusy(false);}}}
  async function rollDamage(a:CreatureAction){try{if(sharedRoll){for(const v of a.damages)roll(await sharedRoll((a.name||'Действие')+' · '+(v.type||'Урон'),v.dice,0));return;}const parts=a.damages.map(v=>({type:v.type,result:actionDamage(v.type||'Урон',v.dice)}));if(!parts.length)throw new Error('Добавьте формулу урона.');roll({id:uid(),label:(a.name||'Действие')+' — урон',detail:parts.map(p=>(p.type||'Урон')+': '+p.result.detail+' = '+p.result.total).join(' · '),total:parts.reduce((sum,p)=>sum+p.result.total,0)});}catch(e){error(e);}}

  return <fieldset className="ch-sheet" disabled={busy}>
    <div className="ch-identity ch-block">
      <Portrait src={d.portrait} name={draft.name}/>
      <div className="ch-photo-controls"><label className="ch-upload">{working?'Обработка…':'Загрузить портрет'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={working} onChange={e=>{void chooseImage(e.target.files?.[0]);e.target.value='';}}/></label>{d.portrait&&<button className="secondary" disabled={working} onClick={()=>set('portrait','')}>Убрать</button>}</div>
      <div className="ch-name"><TextField label="Название существа" value={draft.name} change={setName} placeholder="Название"/><div className="ch-fields two"><Field label="Вид"><select value={d.type} onChange={e=>set('type',e.target.value)}>{CREATURE_TYPES.map(t=><option key={t}>{t}</option>)}</select></Field><Field label="Размер"><select value={d.size} onChange={e=>set('size',e.target.value)}>{SIZES.map(s=><option key={s}>{s}</option>)}</select></Field><Field label="Опасность (CR)"><select value={d.cr} onChange={e=>set('cr',e.target.value)}>{CR_OPTIONS.map(cr=><option key={cr}>{cr}</option>)}</select></Field><div className="ch-field"><span>Опыт и мастерство</span><strong>{creatureXP(d).toLocaleString('ru')} XP · {signed(crProficiency(d.cr))}</strong></div></div></div>
    </div>
    <div className="ch-tabs" role="tablist" aria-label="Разделы существа">{TABS.map(([key,title])=><button key={key} role="tab" aria-selected={tab===key} aria-controls={'monster-'+key} className={tab===key?'':'secondary'} onClick={()=>setTab(key)}>{title}</button>)}</div>
    <div className="ch-rollbar"><span>Бросок d20</span><select aria-label="Режим броска" value={mode} onChange={e=>setMode(e.target.value as RollMode)}><option value="normal">Обычный</option><option value="advantage">Преимущество</option><option value="disadvantage">Помеха</option></select><button className="secondary" onClick={()=>check('d20',0)}>Бросить</button></div>
    {message&&<p className="notice" role="status">{message}</p>}
    {rolls[0]&&<div className="ch-result"><div><strong>{rolls[0].label}</strong><small>{rolls[0].detail}</small></div><b>{rolls[0].total}</b></div>}
    {flash&&<div className="ch-toast" role="status"><div>{message?<strong>{message}</strong>:rolls[0]&&<><strong>{rolls[0].label}</strong><small>{rolls[0].detail}</small></>}</div>{!message&&rolls[0]&&<b>{rolls[0].total}</b>}<button className="secondary" aria-label="Закрыть результат" onClick={()=>setFlash(false)}>×</button></div>}

    <div role="tabpanel" id={'monster-'+tab} className="ch-tab-content">
      {tab==='main'&&<>
        <Block title="Основные характеристики" extra={<span className="ch-proficiency">Мастерство {signed(crProficiency(d.cr))}</span>}>
          <div className="ch-abilities">{ABILITIES.map(a=><div className="ch-ability" key={a.key}><strong>{a.name}</strong><Num label="Значение" min={1} max={30} value={d.abilities[a.key]} change={v=>editData(old=>({...old,abilities:{...old.abilities,[a.key]:v}}))}/><button onClick={()=>check(a.name,modifier(d.abilities[a.key]))}>{signed(modifier(d.abilities[a.key]))} · d20</button></div>)}</div>
        </Block>
        <Block title="Здоровье и защита">
          <div className="ch-fields two"><Num label="Максимальное HP" value={d.maxHp} min={1} max={99999} change={v=>set('maxHp',v)}/><Num label="Класс доспеха" value={d.ac} max={99} change={v=>set('ac',v)}/><TextField label="Кости хитов (формула)" value={d.hitDice} placeholder="3d8+3" change={v=>set('hitDice',v)}/><TextField label="Доспех / защита" value={d.armor} change={v=>set('armor',v)}/></div>
          <div className="ch-actions"><button className="secondary" disabled={!d.hitDice.trim()} onClick={()=>{try{if(sharedRoll)void sharedRoll('Кости хитов',d.hitDice,0).then(roll).catch(error);else roll(damageRoll('Кости хитов',d.hitDice));}catch(e){error(e);}}}>Бросить кости хитов</button><button className="secondary" onClick={()=>check('Инициатива',modifier(d.abilities.dex)+d.initiativeBonus)}>Инициатива {signed(modifier(d.abilities.dex)+d.initiativeBonus)}</button></div>
          <Num label="Доп. бонус инициативы" value={d.initiativeBonus} min={-30} max={30} change={v=>set('initiativeBonus',v)}/>
        </Block>
        <Block title="Перемещение (в футах)">
          <div className="ch-fields three">{([['speed','Ходьба'],['fly','Полёт'],['swim','Плавание'],['climb','Лазание'],['burrow','Рытьё']] as const).map(([key,label])=><Num key={key} label={label} value={d[key]} change={v=>set(key,v)}/>)}</div><Check label="Парение" checked={d.hover} change={v=>set('hover',v)}/>
        </Block>
        <Block title="Тип и опасность">
          <div className="ch-fields two"><TextField label="Подтип" value={d.subtype} change={v=>set('subtype',v)}/><TextField label="Мировоззрение" value={d.alignment} change={v=>set('alignment',v)}/></div>
          <Check label="Указать опыт вручную" checked={d.xpOverride!==null} change={v=>set('xpOverride',v?creatureXP(d):null)}/>{d.xpOverride!==null&&<Num label="Опыт (XP)" value={d.xpOverride} max={999999999} change={v=>set('xpOverride',v)}/>}
        </Block>
        <Block title="Защита и чувства">
          <Area label="Уязвимости к урону" value={d.vulnerabilities} change={v=>set('vulnerabilities',v)}/><Area label="Сопротивления урону" value={d.resistances} change={v=>set('resistances',v)}/><Area label="Иммунитеты к урону" value={d.immunities} change={v=>set('immunities',v)}/><Area label="Иммунитеты к состояниям" value={d.conditionImmunities} change={v=>set('conditionImmunities',v)}/>
          <div className="ch-fields two">{([['darkvision','Тёмное зрение'],['blindsight','Слепое зрение'],['tremorsense','Чувство вибрации'],['truesight','Истинное зрение']] as const).map(([key,label])=><Num key={key} label={label+' (футы)'} value={d[key]} change={v=>set(key,v)}/>)}</div>
          <p className="ch-proficiency">Пассивная внимательность: {10+creatureSkill(d,'perception','wis')}</p><Area label="Дополнительные чувства" value={d.senses} change={v=>set('senses',v)}/><Area label="Языки" value={d.languages} change={v=>set('languages',v)}/>
        </Block>
      </>}
      {tab==='skills'&&<>
        <Block title="Спасброски">{ABILITIES.map(a=><div className="ch-entry" key={a.key}><div className="ch-heading"><Check label={a.name} checked={d.saves[a.key]} change={v=>editData(old=>({...old,saves:{...old.saves,[a.key]:v}}))}/><button className="secondary" onClick={()=>check('Спасбросок: '+a.name,creatureSave(d,a.key))}>{signed(creatureSave(d,a.key))} · d20</button></div><Num label="Доп. бонус" value={d.saveAdjustments[a.key]??0} min={-30} max={30} change={v=>editData(old=>({...old,saveAdjustments:{...old.saveAdjustments,[a.key]:v}}))}/></div>)}</Block>
        <Block title="Навыки" extra={<span className="ch-proficiency">Пасс. внимательность: {10+creatureSkill(d,'perception','wis')}</span>}>{SKILLS.map(([key,name,a])=><div className="ch-entry" key={key}><div className="ch-heading"><strong>{name} · {ABILITIES.find(x=>x.key===a)?.short}</strong><button className="secondary" onClick={()=>check(name,creatureSkill(d,key,a))}>{signed(creatureSkill(d,key,a))} · d20</button></div><div className="ch-fields two"><Field label="Владение"><select value={d.skills[key]??0} onChange={e=>editData(old=>({...old,skills:{...old.skills,[key]:Number(e.target.value) as SkillRank}}))}><option value={0}>Нет</option><option value={1}>Владение</option><option value={2}>Экспертиза</option></select></Field><Num label="Доп. бонус" value={d.skillAdjustments[key]??0} min={-30} max={30} change={v=>editData(old=>({...old,skillAdjustments:{...old.skillAdjustments,[key]:v}}))}/></div></div>)}</Block>
      </>}
      {tab==='actions'&&<>
        <Block title="Легендарные ресурсы"><div className="ch-fields two"><Num label="Действий за раунд" value={d.legendaryActions} max={99} change={v=>set('legendaryActions',v)}/><Num label="Легендарных сопротивлений" value={d.legendaryResistances} max={99} change={v=>set('legendaryResistances',v)}/></div></Block>
        <Block title="Особенности и действия">
          <div className="ch-fields two"><Field label="Вид нового действия"><select value={actionKind} onChange={e=>setActionKind(e.target.value as ActionKind)}>{ACTION_KINDS.map(a=><option key={a.key} value={a.key}>{a.label}</option>)}</select></Field><div className="ch-field"><span>Добавить</span><button disabled={d.actions.length>=100} onClick={()=>editData(old=>({...old,actions:[...old.actions,newAction(actionKind)]}))}>+ Действие</button></div></div>
          {!d.actions.length&&<p className="ch-muted">Добавьте особенность, атаку или другое действие.</p>}
          {ACTION_KINDS.map(category=>{const list=d.actions.filter(a=>a.kind===category.key);return list.length>0&&<section key={category.key} style={{display:'grid',gap:10}}><h3>{category.label}</h3>{list.map(a=><div className="ch-entry" key={a.id}>
            <div className="ch-heading"><strong>{a.name||category.label}</strong><button className="danger" onClick={()=>editData(old=>({...old,actions:old.actions.filter(x=>x.id!==a.id)}))}>Убрать</button></div>
            <TextField label="Название" value={a.name} change={v=>patchAction(a.id,{name:v})}/>
            <div className="ch-fields two"><Field label="Вид действия"><select value={a.kind} onChange={e=>patchAction(a.id,{kind:e.target.value as ActionKind})}>{ACTION_KINDS.map(k=><option value={k.key} key={k.key}>{k.label}</option>)}</select></Field><Field label="Проверка"><select value={a.resolution} onChange={e=>patchAction(a.id,{resolution:e.target.value as Resolution})}><option value="none">Без броска</option><option value="melee">Ближняя атака</option><option value="ranged">Дальняя атака</option><option value="save">Спасбросок цели</option></select></Field></div>
            {a.resolution!=='none'&&<div className="ch-fields two">
              {a.resolution==='save'?<><AbilitySelect label="Спасбросок цели" value={a.saveAbility} change={v=>patchAction(a.id,{saveAbility:v})}/><Num label="Сложность (Сл)" value={a.saveDC} max={99} change={v=>patchAction(a.id,{saveDC:v})}/><Check label="Половина урона при успехе" checked={a.halfOnSave} change={v=>patchAction(a.id,{halfOnSave:v})}/></>:<Num label="Бонус попадания" value={a.attackBonus} min={-30} max={30} change={v=>patchAction(a.id,{attackBonus:v})}/>}
              <Num label={a.resolution==='melee'?'Досягаемость (футы)':'Дальность (футы)'} value={a.reach} change={v=>patchAction(a.id,{reach:v})}/>
              {a.resolution==='ranged'&&<Num label="Дальняя дистанция (футы)" value={a.longRange} change={v=>patchAction(a.id,{longRange:v})}/>}
            </div>}
            <AreaFields value={a} change={patch=>patchAction(a.id,patch)}/><div className="ch-fields two"><TextField label="Перезарядка / использование" value={a.recharge} placeholder="5–6 или 1/день" change={v=>patchAction(a.id,{recharge:v})}/>{a.kind==='legendary'&&<Num label="Стоимость действия" value={a.cost} min={1} max={99} change={v=>patchAction(a.id,{cost:v})}/>}</div>
            <div className="ch-heading"><strong>Урон</strong><button className="secondary" disabled={a.damages.length>=10} onClick={()=>patchAction(a.id,{damages:[...a.damages,newDamage()]})}>+ Формула</button></div>
            {a.damages.map(v=><div className="ch-entry" key={v.id}><div className="ch-fields two"><TextField label="Кубики или число" value={v.dice} max={50} placeholder="2d6+3" change={value=>patchDamage(a.id,v.id,{dice:value})}/><Field label="Тип урона"><select value={v.type} onChange={e=>patchDamage(a.id,v.id,{type:e.target.value})}><option value="">Не указан</option>{DAMAGE_TYPES.map(t=><option key={t}>{t}</option>)}{v.type&&!DAMAGE_TYPES.includes(v.type as typeof DAMAGE_TYPES[number])&&<option>{v.type}</option>}</select></Field></div><button className="danger" onClick={()=>patchAction(a.id,{damages:a.damages.filter(x=>x.id!==v.id)})}>Убрать формулу</button></div>)}
            <Area label="Эффект и условия" value={a.description} change={v=>patchAction(a.id,{description:v})}/>
            <div className="ch-actions">{(a.resolution==='melee'||a.resolution==='ranged')&&<button onClick={()=>check((a.name||'Атака')+' — попадание',a.attackBonus)}>Попадание {signed(a.attackBonus)}</button>}{a.resolution==='save'&&<span className="ch-proficiency">Спасбросок {ABILITIES.find(v=>v.key===a.saveAbility)?.name} · Сл {a.saveDC}</span>}{!!a.damages.length&&<button className="secondary" onClick={()=>rollDamage(a)}>Бросить урон</button>}{rechargeThreshold(a.recharge)!==null&&<button className="secondary" onClick={()=>{try{if(sharedRoll){void sharedRoll('Перезарядка','1d6',0).then(roll).catch(error);return;}const result=damageRoll('Перезарядка','1d6');roll({...result,detail:result.detail+(result.total>=(rechargeThreshold(a.recharge)??6)?' — восстановлено':' — не восстановлено')});}catch(e){error(e);}}}>Перезарядка d6</button>}</div>
          </div>)}</section>;})}
        </Block>
      </>}
      {tab==='magic'&&<>
        <Block title="Магия существа"><div className="ch-fields three"><AbilitySelect label="Характеристика" value={d.spellAbility} change={v=>set('spellAbility',v)}/><Num label="Доп. бонус атаки" min={-30} max={30} value={d.spellAttackAdjustment} change={v=>set('spellAttackAdjustment',v)}/><Num label="Доп. бонус Сл" min={-30} max={30} value={d.spellDCAdjustment} change={v=>set('spellDCAdjustment',v)}/></div><div className="ch-actions"><span className="ch-proficiency">Сл {creatureSpellDC(d)}</span><button className="secondary" onClick={()=>check('Атака заклинанием',creatureSpellAttack(d))}>Атака {signed(creatureSpellAttack(d))}</button></div><Area label="Особенности колдовства / врождённая магия" value={d.spellNotes} change={v=>set('spellNotes',v)}/></Block>
        <Block title="Ячейки заклинаний"><p className="ch-muted">Количество ячеек существа каждого уровня.</p><div className="ch-fields three">{d.spellSlots.map((count,i)=><Num key={i} label={(i+1)+' уровень'} value={count} max={99} change={v=>editData(old=>({...old,spellSlots:old.spellSlots.map((s,index)=>index===i?v:s)}))}/>)}</div></Block>
        <Block title="Заклинания" extra={<button disabled={d.spells.length>=100} onClick={()=>editData(old=>({...old,spells:[...old.spells,newCreatureSpell()]}))}>+ Заклинание</button>}>
          {d.spells.map(s=><div className="ch-entry" key={s.id}><div className="ch-heading"><strong>{s.name||'Заклинание'}</strong><button className="danger" onClick={()=>editData(old=>({...old,spells:old.spells.filter(x=>x.id!==s.id)}))}>Убрать</button></div><TextField label="Название" value={s.name} change={v=>patchSpell(s.id,{name:v})}/><div className="ch-fields two"><Num label="Уровень (0 — заговор)" value={s.level} max={9} change={v=>patchSpell(s.id,{level:v})}/><TextField label="Дальность" value={s.range} change={v=>patchSpell(s.id,{range:v})}/><TextField label="Использования" value={s.uses} placeholder="По ячейкам / 1 в день / свободно" change={v=>patchSpell(s.id,{uses:v})}/></div><Area label="Эффект" value={s.effect} change={v=>patchSpell(s.id,{effect:v})}/></div>)}
        </Block>
      </>}
      {tab==='notes'&&<>
        <Block title="Описание существа"><Area label="Внешность, поведение, происхождение и заметки" value={d.description} change={v=>set('description',v)}/></Block>
        <Block title="Последние броски" extra={<button className="secondary" disabled={!rolls.length} onClick={()=>setRolls([])}>Очистить</button>}>{!rolls.length&&<p className="ch-muted">Бросков пока нет.</p>}{rolls.map(r=><div className="ch-result ch-history" key={r.id}><div><strong>{r.label}</strong><small>{r.detail}</small></div><b>{r.total}</b></div>)}</Block>
      </>}
    </div>
  </fieldset>;
}

