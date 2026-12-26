import { AreaFields } from './AreaFields';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { supabase, errorMessage } from '../services/supabase';
import { CONDITIONS, ABILITIES, SKILLS, SIZES, bounded, modifier, proficiency, signed, skillBonus, saveBonus, attackBonus, spellAttack, spellDC, defaultData, normalizeData, newAttack, newItem, newSpell, d20Roll, damageRoll } from './characterRules';
import type { Ability, Attack, CharacterData, DiceResult, Item, RollMode, SkillRank, Spell } from './characterRules';
import './characters.css';

type Row = { id:string; name:string; data:unknown; updated_at:string };
type Draft = { id:string|null; name:string; data:CharacterData };
type DataEdit = (fn:(d:CharacterData)=>CharacterData)=>void;

function Field({label, children}:{label:string;children:ReactNode}) {
  return <label className="ch-field"><span>{label}</span>{children}</label>;
}
function TextField({label,value,change,max=100,placeholder}:{label:string;value:string;change:(v:string)=>void;max?:number;placeholder?:string}) {
  return <Field label={label}><input value={value} maxLength={max} placeholder={placeholder} onChange={e=>change(e.target.value)}/></Field>;
}
function NumberField({label,value,change,min=0,max=9999,step=1}:{label:string;value:number;change:(v:number)=>void;min?:number;max?:number;step?:number}) {
  // Пока поле в фокусе, храним строку ввода отдельно от числового значения листа.
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState(String(value));

  function update(raw:string) {
    setDraft(raw);
    if(raw.trim()==='') return;
    const n=Number(raw);
    // Допустимые числа обновляют расчёты сразу, промежуточный ввод не ограничиваем.
    if(Number.isFinite(n)&&n>=min&&n<=max&&(step!==1||Number.isInteger(n))&&n!==value) change(n);
  }

  function finish(raw:string) {
    setEditing(false);
    // Если пользователь оставил пустое/незавершённое поле, сохраняем последнее допустимое значение.
    if(raw.trim()==='') return;
    const n=Number(raw);
    if(!Number.isFinite(n)) return;
    const next=step===1?bounded(n,min,max):Math.max(min,Math.min(max,n));
    if(next!==value) change(next);
  }

  return <Field label={label}><input
    type="number"
    inputMode={step===1&&min>=0?'numeric':'decimal'}
    value={editing?draft:String(value)}
    min={min}
    max={max}
    step={step}
    onFocus={()=>{setDraft(String(value));setEditing(true);}}
    onChange={e=>update(e.target.value)}
    onBlur={e=>finish(e.currentTarget.value)}
    onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}}}
  /></Field>;
}
function Area({label,value,change,max=3000}:{label:string;value:string;change:(v:string)=>void;max?:number}) {
  return <Field label={label}><textarea rows={3} value={value} maxLength={max} onChange={e=>change(e.target.value)}/></Field>;
}
function Check({label,checked,change}:{label:string;checked:boolean;change:(v:boolean)=>void}) {
  return <label className="ch-check"><input type="checkbox" checked={checked} onChange={e=>change(e.target.checked)}/><span>{label}</span></label>;
}
function AbilitySelect({label,value,change}:{label:string;value:Ability;change:(v:Ability)=>void}) {
  return <Field label={label}><select value={value} onChange={e=>change(e.target.value as Ability)}>{ABILITIES.map(a=><option key={a.key} value={a.key}>{a.name}</option>)}</select></Field>;
}
function Block({title,children,extra}:{title:string;children:ReactNode;extra?:ReactNode}) {
  return <section className="ch-block"><div className="ch-heading"><h3>{title}</h3>{extra}</div>{children}</section>;
}
function Avatar({portrait,name}:{portrait:string;name:string}) {
  return <div className="ch-avatar" style={{position:"relative"}}>{portrait?<img style={{position:"absolute",inset:0,display:"block",width:"100%",height:"100%",objectFit:"cover",objectPosition:"center"}} src={portrait} alt={name?'Портрет '+name:'Портрет'}/>:<span aria-hidden="true">{name.trim().slice(0,1).toUpperCase()||'♙'}</span>}</div>;
}
async function portraitFromFile(file:File):Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Выберите PNG, JPG или WebP.');
  if(file.size>8*1024*1024) throw new Error('Максимальный размер исходного изображения — 8 МБ.');
  const url=URL.createObjectURL(file);
  try {
    const img=new Image();img.src=url;await img.decode();
    if(!img.naturalWidth||!img.naturalHeight) throw new Error('Не удалось прочитать изображение.');
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=320;
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Не удалось обработать изображение.');
    ctx.fillStyle='#24212a';ctx.fillRect(0,0,320,320);
    // Пропорции сохраняются: берём центральный квадрат без пустых полос по краям.
    const side=Math.min(img.naturalWidth,img.naturalHeight);
    const sx=(img.naturalWidth-side)/2, sy=(img.naturalHeight-side)/2;
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(img,sx,sy,side,side,0,0,320,320);
    let result=canvas.toDataURL('image/jpeg',0.85);
    if(result.length>220000)result=canvas.toDataURL('image/jpeg',0.55);
    if(result.length>220000)throw new Error('Не удалось уменьшить изображение.');
    return result;
  } finally {URL.revokeObjectURL(url);}
}

export function Characters({userId,onDirtyChange}:{userId:string;onDirtyChange:(dirty:boolean)=>void}) {
  const [rows,setRows]=useState<Row[]>([]);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [dirty,setDirty]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [filter,setFilter]=useState('');
  const [imageBusy,setImageBusy]=useState(false);
  const live=useRef(true), seq=useRef(0), locking=useRef(false);
  const load=useCallback(async()=>{
    const request=++seq.current;
    setLoading(true);
    try {
      const {data,error}=await supabase.from('vtt_characters').select('id,name,data,updated_at').eq('owner_id',userId).order('updated_at',{ascending:false});
      if(error)throw error;
      if(live.current&&seq.current===request){setRows((data??[]) as Row[]);setNotice('');}
    }catch(e){if(live.current&&seq.current===request)setNotice('Не удалось загрузить персонажей: '+errorMessage(e));}
    finally{if(live.current&&seq.current===request)setLoading(false);}
  },[userId]);

  useEffect(()=>{live.current=true;void load();return()=>{live.current=false;seq.current++;};},[load]);
  useEffect(()=>{onDirtyChange(dirty);return()=>onDirtyChange(false);},[dirty,onDirtyChange]);
  useEffect(()=>{
    if(!dirty)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);
  },[dirty]);

  function editData(fn:(d:CharacterData)=>CharacterData){
    setDraft(old=>old?{...old,data:fn(old.data)}:null);setDirty(true);
  }
  function open(row?:Row) {
    setNotice('');setDirty(false);setImageBusy(false);
    setDraft(row?{id:row.id,name:row.name,data:normalizeData(row.data)}:{id:null,name:'',data:defaultData()});
  }
  function cancel(){
    if(dirty&&!window.confirm('Закрыть лист без сохранения изменений?'))return;
    setDraft(null);setDirty(false);setNotice('');setImageBusy(false);
  }
  async function save(){
    if(!draft||locking.current||imageBusy)return;
    const name=draft.name.trim();
    if(!name||name.length>100){setNotice('Введите имя персонажа (1–100 символов).');return;}
    const data=normalizeData(draft.data);
    if(new Blob([JSON.stringify(data)]).size>700000){setNotice('Лист слишком большой. Сократите заметки или изображение.');return;}
    locking.current=true;setBusy(true);setNotice('');
    try {
      const query=draft.id
        ? supabase.from('vtt_characters').update({name,data}).eq('id',draft.id).eq('owner_id',userId)
        : supabase.from('vtt_characters').insert({owner_id:userId,name,data});
      const result=await query.select('id,name,data,updated_at').single();
      if(result.error)throw result.error;
      const row=result.data as Row;
      if(!live.current)return;
      setRows(old=>[row,...old.filter(r=>r.id!==row.id)]);
      setDraft({id:row.id,name:row.name,data:normalizeData(row.data)});setDirty(false);setNotice('Персонаж сохранён.');
    }catch(e){if(live.current)setNotice('Не удалось сохранить: '+errorMessage(e));}
    finally{locking.current=false;if(live.current)setBusy(false);}
  }
  async function remove(row:Row){
    if(locking.current||!window.confirm('Удалить персонажа «'+row.name+'»?'))return;
    locking.current=true;setBusy(true);setNotice('');
    try {
      const {data,error}=await supabase.from('vtt_characters').delete().eq('id',row.id).eq('owner_id',userId).select('id');
      if(error)throw error;
      if(!data?.length)throw new Error('Персонаж не найден или нет доступа.');
      if(live.current)setRows(old=>old.filter(r=>r.id!==row.id));
    }catch(e){if(live.current)setNotice('Не удалось удалить: '+errorMessage(e));}
    finally{locking.current=false;if(live.current)setBusy(false);}
  }

  return <section className="ch-screen">
    {draft?<div className="ch-heading ch-top">
      <button className="secondary" onClick={cancel} disabled={busy||imageBusy}>← Персонажи</button>
      <span className="ch-muted">{dirty?'Есть несохранённые изменения':draft.id?'Лист персонажа':'Новый персонаж'}</span>
      <button onClick={()=>void save()} disabled={busy||imageBusy}>{busy?'Сохранение…':'Сохранить'}</button>
    </div>:<div className="ch-heading ch-top"><h1>Персонажи</h1><button onClick={()=>open()} disabled={busy||loading}>+ Создать персонажа</button></div>}
    {notice&&<p className={notice==='Персонаж сохранён.'?'ch-success':'notice'} role="status">{notice}</p>}
    {draft?<Sheet key={draft.id??'new'} draft={draft} editData={editData} setName={name=>{setDraft(old=>old?{...old,name}:null);setDirty(true);}} busy={busy} setImageBusy={setImageBusy}/>:<>
      <div className="ch-heading ch-list-tools"><input aria-label="Поиск персонажей" placeholder="Поиск по имени" value={filter} onChange={e=>setFilter(e.target.value)}/><button className="secondary" disabled={busy||loading} onClick={()=>void load()}>Обновить</button></div>
      {loading?<p className="ch-muted" role="status">Загрузка персонажей…</p>:<div className="ch-list">
        {rows.filter(row=>row.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())).map(row=>{
          const d=normalizeData(row.data);
          return <article className="ch-card" key={row.id}>
            <div className="ch-card-id"><Avatar portrait={d.portrait} name={row.name}/><div><h2>{row.name}</h2><p className="ch-muted">{[d.race,d.characterClass].filter(Boolean).join(' · ')||'Персонаж'} · ур. {d.level}</p><p>HP {d.hp}/{d.maxHp} · КД {d.ac}</p></div></div>
            <div className="ch-actions"><button disabled={busy} onClick={()=>open(row)}>Открыть лист</button><button className="danger" disabled={busy} onClick={()=>void remove(row)}>Удалить</button></div>
          </article>;
        })}
      </div>}
      {!loading&&!notice&&!rows.length&&<div className="ch-block ch-empty">У вас пока нет персонажей. Создайте первого.</div>}
      {!loading&&rows.length>0&&!rows.some(row=>row.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()))&&<p className="ch-muted">Ничего не найдено.</p>}
    </>}
  </section>;
}

const tabs=[['main','Лист'],['skills','Навыки'],['gear','Оружие и вещи'],['magic','Магия'],['notes','Заметки']] as const;
type Tab=typeof tabs[number][0];

export function Sheet({draft,editData,setName,busy,setImageBusy,sharedRoll,tableMode=false}:{draft:Draft;editData:DataEdit;setName:(v:string)=>void;busy:boolean;setImageBusy:(v:boolean)=>void;sharedRoll?:import('../characters/characterRules').SharedRoll;tableMode?:boolean}) {
  const d=draft.data;
  const [tab,setTab]=useState<Tab>('main');
  const [mode,setMode]=useState<RollMode>('normal');
  const [rolls,setRolls]=useState<DiceResult[]>([]);
  const [localNotice,setLocalNotice]=useState('');
  const [flash,setFlash]=useState(false);
  const [imageWorking,setImageWorking]=useState(false);
  const [castLevels,setCastLevels]=useState<Record<string,number>>({});
  const mounted=useRef(true);
  const lastRollId=rolls[0]?.id;
  useEffect(()=>{
    if(!lastRollId&&!localNotice){setFlash(false);return;}
    setFlash(true);
    const timer=window.setTimeout(()=>setFlash(false),localNotice?5500:3000);
    return()=>window.clearTimeout(timer);
  },[lastRollId,localNotice]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const set=<K extends keyof CharacterData>(key:K,value:CharacterData[K])=>editData(old=>({...old,[key]:value}));
  function roll(result:DiceResult){setLocalNotice('');setRolls(old=>[result,...old].slice(0,12));}
  function checkRoll(label:string,bonus:number){if(sharedRoll)void sharedRoll(label,'1d20',bonus,mode).then(roll).catch(e=>setLocalNotice(errorMessage(e)));else roll(d20Roll(label,bonus,mode));}
  function damage(label:string,formula:string,extra=0){try{if(sharedRoll)void sharedRoll(label,formula,extra).then(roll).catch(e=>setLocalNotice(errorMessage(e)));else roll(damageRoll(label,formula,extra));}catch(error){setLocalNotice(errorMessage(error));}}
  function patchAttack(id:string,patch:Partial<Attack>){editData(old=>({...old,attacks:old.attacks.map(a=>a.id===id?{...a,...patch}:a)}));}
  function patchItem(id:string,patch:Partial<Item>){editData(old=>({...old,inventory:old.inventory.map(a=>a.id===id?{...a,...patch}:a)}));}
  function patchSpell(id:string,patch:Partial<Spell>){editData(old=>({...old,spells:old.spells.map(a=>a.id===id?{...a,...patch}:a)}));}
  function patchSlot(index:number,max:number,remaining:number){editData(old=>({...old,slots:old.slots.map((s,i)=>i===index?{max,remaining:Math.min(remaining,max)}:s)}));}
  function cast(spell:Spell){
    if(spell.level===0){setLocalNotice('Заговор «'+(spell.name||'Без названия')+'»: ячейка не нужна.');return;}
    const level=Math.max(spell.level,castLevels[spell.id]??spell.level);
    if(!d.slots[level-1]?.remaining){setLocalNotice('Нет свободной ячейки этого уровня.');return;}
    editData(old=>({...old,slots:old.slots.map((s,i)=>i===level-1?{...s,remaining:Math.max(0,s.remaining-1)}:s)}));
    setLocalNotice('Отмечен расход ячейки '+level+' уровня. Сохраните лист.');
  }
  async function chooseImage(file?:File){
    if(!file)return;
    setImageWorking(true);setImageBusy(true);setLocalNotice('');
    try {const portrait=await portraitFromFile(file);if(mounted.current)set('portrait',portrait);}
    catch(e){if(mounted.current)setLocalNotice(errorMessage(e));}
    finally {if(mounted.current){setImageWorking(false);setImageBusy(false);}}
  }

  return <fieldset className="ch-sheet" disabled={busy}>
    <div className="ch-identity ch-block">
      <Avatar portrait={d.portrait} name={draft.name}/>
      <div className="ch-photo-controls"><label className="ch-upload secondary">{imageWorking?'Обработка…':'Загрузить портрет'}<input type="file" accept="image/png,image/jpeg,image/webp" disabled={imageWorking} onChange={e=>{void chooseImage(e.target.files?.[0]);e.target.value='';}}/></label>{d.portrait&&<button className="secondary" onClick={()=>set('portrait','')} disabled={imageWorking}>Убрать</button>}</div>
      <div className="ch-name"><TextField label="Имя персонажа" value={draft.name} change={setName} placeholder="Введите имя"/><div className="ch-fields two"><TextField label="Класс" value={d.characterClass} change={v=>set('characterClass',v)}/><NumberField label="Уровень" value={d.level} min={1} max={20} change={v=>set('level',v)}/></div></div>
    </div>
    <div className="ch-tabs" role="tablist" aria-label="Разделы листа">{tabs.map(([key,name])=><button key={key} role="tab" aria-selected={tab===key} aria-controls={'ch-tab-'+key} className={tab===key?'':'secondary'} onClick={()=>setTab(key)}>{name}</button>)}</div>
    <div className="ch-rollbar">
      <span>Бросок d20</span><select aria-label="Режим броска" value={mode} onChange={e=>setMode(e.target.value as RollMode)}><option value="normal">Обычный</option><option value="advantage">Преимущество</option><option value="disadvantage">Помеха</option></select>
      <button className="secondary" onClick={()=>checkRoll('d20',0)}>Бросить</button>
    </div>
    {localNotice&&<p className="notice" role="status">{localNotice}</p>}
    {rolls[0]&&<div className="ch-result"><div><strong>{rolls[0].label}</strong><small>{rolls[0].detail}</small></div><b>{rolls[0].total}</b></div>}
    {flash&&<div className="ch-toast" role="status"><div>{localNotice?<strong>{localNotice}</strong>:rolls[0]&&<><strong>{rolls[0].label}</strong><small>{rolls[0].detail}</small></>}</div>{!localNotice&&rolls[0]&&<b>{rolls[0].total}</b>}<button className="secondary" aria-label="Закрыть результат" onClick={()=>setFlash(false)}>×</button></div>}
    <div role="tabpanel" id={'ch-tab-'+tab} className="ch-tab-content">
    {tab==='main'&&<>
      <Block title="Характеристики" extra={<span className="ch-proficiency">Мастерство {signed(proficiency(d.level))}</span>}>
        <div className="ch-abilities">{ABILITIES.map(a=><div className="ch-ability" key={a.key}>
          <strong>{a.name}</strong><NumberField label="Значение" min={1} max={30} value={d.abilities[a.key]} change={v=>editData(old=>({...old,abilities:{...old.abilities,[a.key]:v}}))}/>
          <button onClick={()=>checkRoll(a.name,modifier(d.abilities[a.key]))}>{signed(modifier(d.abilities[a.key]))} · d20</button>
        </div>)}</div>
      </Block>
      <Block title="Здоровье и защита">
        <div className="ch-hp-line"><strong>{d.hp} / {d.maxHp} HP</strong><span>Временные: {d.tempHp}</span></div><div className="ch-hp-track"><div style={{width:Math.max(0,Math.min(100,d.hp/d.maxHp*100))+'%'}}/></div>
        <div className="ch-fields three">
          <NumberField label="Текущее HP" value={d.hp} max={d.maxHp} change={v=>set('hp',v)}/>
          <NumberField label="Макс. HP" value={d.maxHp} min={1} change={v=>editData(old=>({...old,maxHp:v,hp:Math.min(old.hp,v)}))}/>
          <NumberField label="Временное HP" value={d.tempHp} change={v=>set('tempHp',v)}/>
          <NumberField label="Класс доспеха" value={d.ac} max={99} change={v=>set('ac',v)}/>
          <NumberField label="Скорость (футы)" value={d.speed} max={999} change={v=>set('speed',v)}/>
          <NumberField label="Бонус инициативы" value={d.initiativeBonus} min={-30} max={30} change={v=>set('initiativeBonus',v)}/>
        </div>
        <div className="ch-actions"><button className="secondary" onClick={()=>checkRoll('Инициатива',modifier(d.abilities.dex)+d.initiativeBonus)}>Инициатива {signed(modifier(d.abilities.dex)+d.initiativeBonus)}</button><Check label="Вдохновение" checked={d.inspiration} change={v=>set('inspiration',v)}/></div>
        <div className="ch-fields three"><Field label="Кость хитов"><select value={d.hitDie} onChange={e=>set('hitDie',e.target.value)}>{['d6','d8','d10','d12'].map(x=><option key={x}>{x}</option>)}</select></Field><NumberField label="Всего костей" value={d.hitDiceMax} max={99} change={v=>editData(old=>({...old,hitDiceMax:v,hitDiceRemaining:Math.min(old.hitDiceRemaining,v)}))}/><NumberField label="Осталось" value={d.hitDiceRemaining} max={d.hitDiceMax} change={v=>set('hitDiceRemaining',v)}/></div>
        {!tableMode&&<><div className="ch-fields two"><NumberField label="Спасброски смерти · успехи" max={3} value={d.deathSuccess} change={v=>set('deathSuccess',v)}/><NumberField label="Спасброски смерти · провалы" max={3} value={d.deathFailure} change={v=>set('deathFailure',v)}/></div>
        <button className="secondary" onClick={()=>roll(d20Roll('Спасбросок смерти',0,'normal'))}>Бросок спасброска смерти</button></>}
        <Area label="Состояния" value={d.conditions} change={v=>set('conditions',v)}/>
        <Area label="Сопротивления урону (через запятую)" value={d.resistances} change={v=>set('resistances',v)}/>
        <Area label="Иммунитеты к урону (через запятую)" value={d.immunities} change={v=>set('immunities',v)}/>
        <Area label="Уязвимости к урону (через запятую)" value={d.vulnerabilities} change={v=>set('vulnerabilities',v)}/>
      </Block>
      <Block title="О персонаже"><div className="ch-fields two">
        <TextField label="Раса" value={d.race} change={v=>set('race',v)}/>
        <TextField label="Подкласс" value={d.subclass} change={v=>set('subclass',v)}/>
        <TextField label="Предыстория" value={d.background} change={v=>set('background',v)}/>
        <TextField label="Мировоззрение" value={d.alignment} change={v=>set('alignment',v)}/>
        <Field label="Размер"><select value={d.size} onChange={e=>set('size',e.target.value)}>{SIZES.map(s=><option key={s}>{s}</option>)}</select></Field>
        <NumberField label="Опыт" value={d.xp} max={999999999} change={v=>set('xp',v)}/>
      </div></Block>
    </>}
    {tab==='skills'&&<>
      <Block title="Спасброски">
        {ABILITIES.map(a=><div className="ch-skill" key={a.key}><Check label={a.name} checked={d.saves[a.key]} change={v=>editData(old=>({...old,saves:{...old.saves,[a.key]:v}}))}/><button className="secondary" onClick={()=>checkRoll('Спасбросок: '+a.name,saveBonus(d,a.key))}>{signed(saveBonus(d,a.key))} · d20</button></div>)}
      </Block>
      <Block title="Навыки" extra={<span className="ch-proficiency">Пасс. внимательность: {10+skillBonus(d,'perception','wis')}</span>}>
        {SKILLS.map(([key,name,a])=><div key={key} className="ch-skill"><div><strong>{name}</strong><small>{ABILITIES.find(x=>x.key===a)?.short}</small></div><select aria-label={'Владение: '+name} value={d.skills[key]??0} onChange={e=>editData(old=>({...old,skills:{...old.skills,[key]:Number(e.target.value) as SkillRank}}))}><option value={0}>Нет</option><option value={0.5}>Половина</option><option value={1}>Владение</option><option value={2}>Экспертиза</option></select><button className="secondary" onClick={()=>checkRoll(name,skillBonus(d,key,a))}>{signed(skillBonus(d,key,a))} · d20</button></div>)}
      </Block>
      <Block title="Владения и языки"><Area label="Оружие, доспехи, инструменты" value={d.proficiencies} change={v=>set('proficiencies',v)}/><Area label="Языки" value={d.languages} change={v=>set('languages',v)}/></Block>
    </>}
    {tab==='gear'&&<>
      <Block title="Оружие и атаки" extra={<button disabled={d.attacks.length>=100} onClick={()=>editData(old=>({...old,attacks:[...old.attacks,newAttack()]}))}>+ Оружие</button>}>
        {!d.attacks.length&&<p className="ch-muted">Добавьте оружие или особую атаку.</p>}
        {d.attacks.map(a=><div className="ch-entry" key={a.id}>
          <div className="ch-heading"><strong>{a.name||'Новая атака'}</strong><button className="danger" onClick={()=>editData(old=>({...old,attacks:old.attacks.filter(x=>x.id!==a.id)}))}>Убрать</button></div>
          <TextField label="Название" value={a.name} change={v=>patchAttack(a.id,{name:v})}/>
          <div className="ch-fields two"><AbilitySelect label="Характеристика" value={a.ability} change={v=>patchAttack(a.id,{ability:v})}/><NumberField label="Доп. бонус попадания" value={a.bonus} min={-30} max={30} change={v=>patchAttack(a.id,{bonus:v})}/><NumberField label="Дальность (футы)" value={a.range} change={v=>patchAttack(a.id,{range:v})}/><TextField label="Тип урона" value={a.damageType} change={v=>patchAttack(a.id,{damageType:v})}/><TextField label="Кубики урона" value={a.dice} max={50} change={v=>patchAttack(a.id,{dice:v})} placeholder="1d8"/><div className="ch-check-stack"><Check label="Владение оружием" checked={a.proficient} change={v=>patchAttack(a.id,{proficient:v})}/><Check label="Добавить модификатор к урону" checked={a.addAbility} change={v=>patchAttack(a.id,{addAbility:v})}/></div></div>
          <AreaFields value={a} change={patch=>patchAttack(a.id,patch)}/><Area label="Свойства и заметки" value={a.notes} max={500} change={v=>patchAttack(a.id,{notes:v})}/>
          <div className="ch-actions"><button onClick={()=>checkRoll((a.name||'Атака')+' — попадание',attackBonus(d,a))}>Попадание {signed(attackBonus(d,a))}</button><button className="secondary" onClick={()=>damage((a.name||'Атака')+' — урон',a.dice,a.addAbility?modifier(d.abilities[a.ability]):0)}>Урон</button></div>
        </div>)}
      </Block>
      <Block title="Инвентарь" extra={<button disabled={d.inventory.length>=100} onClick={()=>editData(old=>({...old,inventory:[...old.inventory,newItem()]}))}>+ Предмет</button>}>
        <p className="ch-muted">Общий вес: {Math.round(d.inventory.reduce((sum,i)=>sum+i.weight*i.quantity,0)*100)/100} фунтов</p>
        {d.inventory.map(i=><div className="ch-entry" key={i.id}><div className="ch-heading"><strong>{i.name||'Новый предмет'}</strong><button className="danger" onClick={()=>editData(old=>({...old,inventory:old.inventory.filter(x=>x.id!==i.id)}))}>Убрать</button></div><TextField label="Название" value={i.name} change={v=>patchItem(i.id,{name:v})}/><div className="ch-fields two"><NumberField label="Количество" value={i.quantity} max={99999} change={v=>patchItem(i.id,{quantity:v})}/><NumberField label="Вес одного (фунты)" value={i.weight} max={100000} step={0.01} change={v=>patchItem(i.id,{weight:v})}/></div><Area label="Описание" value={i.notes} max={500} change={v=>patchItem(i.id,{notes:v})}/></div>)}
      </Block>
      <Block title="Монеты"><div className="ch-fields three">{([['cp','Медь'],['sp','Серебро'],['ep','Электрум'],['gp','Золото'],['pp','Платина']] as const).map(([key,label])=><NumberField key={key} label={label} value={d.coins[key]} max={99999999} change={v=>editData(old=>({...old,coins:{...old.coins,[key]:v}}))}/>)}</div></Block>
    </>}
    {tab==='magic'&&<>
      <Block title="Заклинательная характеристика">
        <div className="ch-fields three"><AbilitySelect label="Характеристика" value={d.spellAbility} change={v=>set('spellAbility',v)}/><NumberField label="Доп. бонус атаки" min={-30} max={30} value={d.spellBonus} change={v=>set('spellBonus',v)}/><NumberField label="Доп. бонус Сл" min={-30} max={30} value={d.spellDcBonus} change={v=>set('spellDcBonus',v)}/></div>
        <div className="ch-actions"><span className="ch-proficiency">Сл спасброска {spellDC(d)}</span><button className="secondary" onClick={()=>checkRoll('Атака заклинанием',spellAttack(d))}>Атака {signed(spellAttack(d))}</button></div>
      </Block>
      <Block title="Ячейки заклинаний" extra={<button className="secondary" onClick={()=>editData(old=>({...old,slots:old.slots.map(s=>({...s,remaining:s.max}))}))}>Восстановить все</button>}>
        <p className="ch-muted">Укажите количество ячеек по классу и уровню персонажа.</p>
        <div className="ch-slots">{d.slots.map((s,i)=><div className="ch-entry ch-slot" key={i}><strong>{i+1} ур.</strong><NumberField label="Всего" value={s.max} max={99} change={v=>patchSlot(i,v,s.remaining)}/><NumberField label="Осталось" value={s.remaining} max={s.max} change={v=>patchSlot(i,s.max,v)}/></div>)}</div>
      </Block>
      <Block title="Заклинания" extra={<button disabled={d.spells.length>=100} onClick={()=>editData(old=>({...old,spells:[...old.spells,newSpell()]}))}>+ Заклинание</button>}>
        {d.spells.map(s=>{const level=Math.max(s.level,castLevels[s.id]??s.level);return <div className="ch-entry" key={s.id}>
          <div className="ch-heading"><strong>{s.name||'Новое заклинание'}</strong><button className="danger" onClick={()=>editData(old=>({...old,spells:old.spells.filter(x=>x.id!==s.id)}))}>Убрать</button></div>
          <TextField label="Название" value={s.name} change={v=>patchSpell(s.id,{name:v})}/>
          <div className="ch-fields two"><NumberField label="Уровень (0 = заговор)" value={s.level} max={9} change={v=>{patchSpell(s.id,{level:v});setCastLevels(old=>({...old,[s.id]:v}));}}/><TextField label="Школа" value={s.school} change={v=>patchSpell(s.id,{school:v})}/><TextField label="Дальность" value={s.range} change={v=>patchSpell(s.id,{range:v})}/><TextField label="Время накладывания" value={s.castingTime} change={v=>patchSpell(s.id,{castingTime:v})}/><TextField label="Длительность" value={s.duration} change={v=>patchSpell(s.id,{duration:v})}/><TextField label="Компоненты" value={s.components} max={200} change={v=>patchSpell(s.id,{components:v})}/></div>
          <div className="ch-actions"><Check label="Подготовлено" checked={s.prepared} change={v=>patchSpell(s.id,{prepared:v})}/><Check label="Концентрация" checked={s.concentration} change={v=>patchSpell(s.id,{concentration:v})}/><Check label="Ритуал" checked={s.ritual} change={v=>patchSpell(s.id,{ritual:v})}/></div>
          <Area label="Эффект" value={s.effect} change={v=>patchSpell(s.id,{effect:v})}/><TextField label={s.resolution==='heal'?'Формула лечения':'Кубики урона (необязательно)'} value={s.dice} max={50} change={v=>patchSpell(s.id,{dice:v})} placeholder="2d6"/>
          <div className="ch-fields two">
            <Field label="На игровом столе"><select value={s.resolution} onChange={e=>patchSpell(s.id,{resolution:e.target.value as Spell['resolution']})}><option value="manual">Ручное применение</option><option value="attack">Атака против КД</option><option value="save">Спасбросок цели</option><option value="heal">Лечение HP</option><option value="effect">Состояние без броска</option></select></Field>
            <Field label="Расход хода"><select value={s.actionKind} onChange={e=>patchSpell(s.id,{actionKind:e.target.value as Spell['actionKind']})}><option value="action">Действие</option><option value="bonus">Бонусное действие</option></select></Field>
            <AreaFields value={s} change={patch=>patchSpell(s.id,patch)}/>
            {s.resolution==='manual'&&(s.areaShape==='sphere'||s.areaShape==='cube'||s.areaShape==='rectangle')&&<NumberField label="Дальность до точки области (футы)" value={s.rangeFeet} max={9999} change={v=>patchSpell(s.id,{rangeFeet:v})}/>}
            {s.resolution!=='manual'&&<><NumberField label="Дальность от заклинателя (футы)" value={s.rangeFeet} max={9999} change={v=>patchSpell(s.id,{rangeFeet:v})}/>
              {s.areaShape==='none'&&<NumberField label="Максимум разных целей" min={1} max={12} value={s.maxTargets} change={v=>patchSpell(s.id,{maxTargets:v})}/>}
              {s.resolution!=='heal'&&<TextField label="Тип урона" value={s.damageType} change={v=>patchSpell(s.id,{damageType:v})}/>}
              <Check label="Добавить модификатор заклинателя к формуле" checked={s.addSpellAbility} change={v=>patchSpell(s.id,{addSpellAbility:v})}/>
              {s.level>0&&<><TextField label="Доп. кубики за каждый уровень ячейки выше базового" value={s.upcastDice} max={50} placeholder="1d6" change={v=>patchSpell(s.id,{upcastDice:v})}/>{s.areaShape==='none'&&<NumberField label="Доп. целей за каждый уровень выше базового" value={s.upcastTargets} max={12} change={v=>patchSpell(s.id,{upcastTargets:v})}/>}</>}
            </>}
            {(s.resolution==='attack'||s.resolution==='save'||s.resolution==='effect')&&<>
              <Field label={s.resolution==='effect'?'Накладываемое состояние':'Состояние при попадании / провале спасброска'}><select value={s.condition} onChange={e=>patchSpell(s.id,{condition:e.target.value as Spell['condition']})}><option value="">Не накладывать</option>{CONDITIONS.filter(c=>c.key!=='exhaustion').map(c=><option key={c.key} value={c.key}>{c.name}</option>)}</select></Field>
              {s.condition&&<><NumberField label="Раундов (0 = до снятия)" min={0} max={1000} value={s.conditionRounds} change={v=>patchSpell(s.id,{conditionRounds:v})}/><small>При концентрации состояние также снимается, когда концентрация прекращается. Формула урона необязательна.</small></>}
            </>}
            {s.resolution==='save'&&<><AbilitySelect label="Характеристика цели" value={s.saveAbility} change={v=>patchSpell(s.id,{saveAbility:v})}/><Check label="Половина урона при успехе" checked={s.halfOnSave} change={v=>patchSpell(s.id,{halfOnSave:v})}/></>}
          </div>
          {s.level>0&&<Field label="Уровень расходуемой ячейки"><select value={level} onChange={e=>setCastLevels(old=>({...old,[s.id]:Number(e.target.value)}))}>{Array.from({length:10-s.level},(_,i)=>s.level+i).map(n=><option key={n} value={n}>{n} ур. · осталось {d.slots[n-1]?.remaining??0}</option>)}</select></Field>}
          <div className="ch-actions"><button disabled={tableMode||(s.level>0&&!d.slots[level-1]?.remaining)} onClick={()=>cast(s)}>{s.level===0?'Применить заговор':'Расходовать ячейку'}</button>{s.dice.trim()&&<button className="secondary" onClick={()=>damage(s.name||(s.resolution==='heal'?'Лечение':'Урон заклинания'),s.dice,s.addSpellAbility?modifier(d.abilities[d.spellAbility]):0)}>{s.resolution==='heal'?'Бросок лечения':'Бросок урона'}</button>}</div>
        </div>;})}
      </Block>
    </>}
    {tab==='notes'&&<>
      <Block title="Особенности и способности"><Area label="Способности класса, расы и черты" value={d.features} change={v=>set('features',v)}/></Block>
      <Block title="Личность"><Area label="Черты характера" value={d.traits} change={v=>set('traits',v)}/><Area label="Идеалы" value={d.ideals} change={v=>set('ideals',v)}/><Area label="Привязанности" value={d.bonds} change={v=>set('bonds',v)}/><Area label="Слабости" value={d.flaws} change={v=>set('flaws',v)}/><Area label="История персонажа" value={d.biography} change={v=>set('biography',v)}/><Area label="Заметки" value={d.notes} change={v=>set('notes',v)}/></Block>
      <Block title="Последние броски" extra={<button className="secondary" onClick={()=>setRolls([])} disabled={!rolls.length}>Очистить</button>}>{!rolls.length&&<p className="ch-muted">Бросков пока нет.</p>}{rolls.map(r=><div className="ch-result ch-history" key={r.id}><div><strong>{r.label}</strong><small>{r.detail}</small></div><b>{r.total}</b></div>)}</Block>
    </>}
    </div>
  </fieldset>;
}



