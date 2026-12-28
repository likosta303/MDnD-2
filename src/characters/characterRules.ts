export const ABILITIES = [
  { key: 'str', name: 'Сила', short: 'СИЛ' },
  { key: 'dex', name: 'Ловкость', short: 'ЛОВ' },
  { key: 'con', name: 'Телосложение', short: 'ТЕЛ' },
  { key: 'int', name: 'Интеллект', short: 'ИНТ' },
  { key: 'wis', name: 'Мудрость', short: 'МДР' },
  { key: 'cha', name: 'Харизма', short: 'ХАР' },
] as const;
export type Ability = typeof ABILITIES[number]['key'];
export const SKILLS = [
  ['athletics', 'Атлетика', 'str'],
  ['acrobatics', 'Акробатика', 'dex'],
  ['sleight', 'Ловкость рук', 'dex'],
  ['stealth', 'Скрытность', 'dex'],
  ['arcana', 'Магия', 'int'],
  ['history', 'История', 'int'],
  ['investigation', 'Расследование', 'int'],
  ['nature', 'Природа', 'int'],
  ['religion', 'Религия', 'int'],
  ['animal', 'Уход за животными', 'wis'],
  ['insight', 'Проницательность', 'wis'],
  ['medicine', 'Медицина', 'wis'],
  ['perception', 'Внимательность', 'wis'],
  ['survival', 'Выживание', 'wis'],
  ['deception', 'Обман', 'cha'],
  ['intimidation', 'Запугивание', 'cha'],
  ['performance', 'Выступление', 'cha'],
  ['persuasion', 'Убеждение', 'cha'],
] as const;
export const SIZES = ['Крошечный', 'Маленький', 'Средний', 'Большой', 'Огромный', 'Гигантский'] as const;
export type SkillRank = 0 | 0.5 | 1 | 2;
export type RollMode = 'normal' | 'advantage' | 'disadvantage';
export type AreaShape = 'none'|'sphere'|'cube'|'cone'|'line'|'rectangle';
export type RangeShape = 'square'|'circle';
export type AreaSettings = {rangeShape:RangeShape;areaShape:AreaShape;areaFeet:number;areaWidthFeet:number};
export const areaSettings=(x:Record<string,unknown>):AreaSettings=>({rangeShape:x.resolution==='ranged'?'circle':x.resolution==='melee'?'square':x.rangeShape==='circle'?'circle':'square',areaShape:['sphere','cube','cone','line'].includes(String(x.areaShape))?x.areaShape as AreaShape:'none',areaFeet:bounded(x.areaFeet??15,5,120,15),areaWidthFeet:bounded(x.areaWidthFeet??5,5,30,5)});
// Conditions are stored on each session token; collection cards are not modified.
export const CONDITIONS = [
  {key:'blinded',name:'Ослеплённый',badge:'ЗР'},
  {key:'charmed',name:'Очарованный',badge:'ОЧ'},
  {key:'deafened',name:'Оглохший',badge:'СЛ'},
  {key:'frightened',name:'Испуганный',badge:'ИС'},
  {key:'grappled',name:'Схваченный',badge:'ЗХ'},
  {key:'incapacitated',name:'Недееспособный',badge:'НД'},
  {key:'invisible',name:'Невидимый',badge:'НВ'},
  {key:'paralyzed',name:'Парализованный',badge:'ПР'},
  {key:'petrified',name:'Окаменевший',badge:'ОК'},
  {key:'poisoned',name:'Отравленный',badge:'ЯД'},
  {key:'prone',name:'Сбитый с ног',badge:'СН'},
  {key:'restrained',name:'Опутанный',badge:'ОП'},
  {key:'stunned',name:'Ошеломлённый',badge:'ОШ'},
  {key:'unconscious',name:'Без сознания',badge:'БС'},
  {key:'exhaustion',name:'Истощение',badge:'ИСТ'}
] as const;
export type ConditionCode=typeof CONDITIONS[number]['key'];
export type SpellCondition=Exclude<ConditionCode,'exhaustion'>|'';
export type EffectInstance={id?:string;rounds:number|null;level:number;source?:string|null;link?:string|null;reach?:number|null;automatic?:boolean};
export type TokenEffects=Partial<Record<ConditionCode,EffectInstance & {instances?:EffectInstance[]}>>;
export const conditionInstances=(e:TokenEffects|undefined,key:ConditionCode):EffectInstance[]=>e?.[key]?.instances??(e?.[key]?[{...e[key]!,id:e[key]!.id??'legacy'}]:[]);
export const exhausted6=(e:TokenEffects|undefined)=>(e?.exhaustion?.level??0)>=6;
export const conditionName=(key:string)=>CONDITIONS.find(c=>c.key===key)?.name??key;
export const spellCondition=(raw:unknown):SpellCondition=>CONDITIONS.some(c=>c.key===raw&&c.key!=='exhaustion')?raw as SpellCondition:'';
export const hasCondition=(e:TokenEffects|undefined,key:ConditionCode)=>!!e?.[key];
export const incapacitated=(e:TokenEffects|undefined)=>exhausted6(e)||['incapacitated','paralyzed','petrified','stunned','unconscious'].some(k=>hasCondition(e,k as ConditionCode));
export const effectiveSpeed=(e:TokenEffects|undefined,s:number)=>['grappled','restrained','paralyzed','petrified','stunned','unconscious'].some(k=>hasCondition(e,k as ConditionCode))||(e?.exhaustion?.level??0)>=5?0:(e?.exhaustion?.level??0)>=2?Math.floor(s/2):s;
export type SharedRoll=(label:string,formula:string,bonus:number,mode?:RollMode)=>Promise<DiceResult>;
export type Attack = AreaSettings & { id: string; name: string; ability: Ability; proficient: boolean; bonus: number; range: number; dice: string; damageType: string; addAbility: boolean; notes: string };
export type Item = { id: string; name: string; quantity: number; weight: number; notes: string };
export type Spell = { id: string; name: string; level: number; school: string; range: string; castingTime: string; duration: string; components: string; prepared: boolean; concentration: boolean; ritual: boolean; effect: string; dice: string; resolution:'manual'|'attack'|'save'|'heal'|'effect'; rangeFeet:number; actionKind:'action'|'bonus'; saveAbility:Ability; halfOnSave:boolean; damageType:string; maxTargets:number; upcastDice:string; upcastTargets:number; addSpellAbility:boolean; condition:SpellCondition;conditionRounds:number; rangeShape:RangeShape;areaShape:AreaShape;areaFeet:number;areaWidthFeet:number };
export type Slot = { max: number; remaining: number };
export type CharacterData = {
  version: 1;
  race: string; characterClass: string; subclass: string; background: string; alignment: string;
  size: string; level: number; xp: number; portrait: string;
  abilities: Record<Ability, number>; saves: Record<Ability, boolean>; skills: Record<string, SkillRank>;
  ac: number; speed: number; initiativeBonus: number; hp: number; maxHp: number; tempHp: number;
  hitDie: string; hitDiceMax: number; hitDiceRemaining: number; inspiration: boolean;
  deathSuccess: number; deathFailure: number; conditions: string; resistances:string; vulnerabilities:string; immunities:string;
  attacks: Attack[]; inventory: Item[]; coins: Record<'cp'|'sp'|'ep'|'gp'|'pp', number>;
  spellAbility: Ability; spellBonus: number; spellDcBonus: number; slots: Slot[]; spells: Spell[];
  features: string; proficiencies: string; languages: string; traits: string; ideals: string; bonds: string; flaws: string; biography: string; notes: string;
};

export const bounded = (value: unknown, min: number, max: number, fallback = min): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.trunc(n))) : fallback;
};
export const modifier = (score: number) => Math.floor((score - 10) / 2);
export const proficiency = (level: number) => 2 + Math.floor((bounded(level,1,20) - 1) / 4);
export const signed = (n: number) => n >= 0 ? '+' + n : String(n);
export const skillBonus = (d: CharacterData, key: string, ability: Ability) => modifier(d.abilities[ability]) + Math.floor(proficiency(d.level) * (d.skills[key] ?? 0));
export const saveBonus = (d: CharacterData, ability: Ability) => modifier(d.abilities[ability]) + (d.saves[ability] ? proficiency(d.level) : 0);
export const attackBonus = (d: CharacterData, attack: Attack) => modifier(d.abilities[attack.ability]) + (attack.proficient ? proficiency(d.level) : 0) + attack.bonus;
export const spellAttack = (d: CharacterData) => modifier(d.abilities[d.spellAbility]) + proficiency(d.level) + d.spellBonus;
export const spellDC = (d: CharacterData) => 8 + modifier(d.abilities[d.spellAbility]) + proficiency(d.level) + d.spellDcBonus;
export const uid = () => crypto.randomUUID();
export const newAttack = (): Attack => ({id:uid(),name:'',ability:'str',proficient:true,bonus:0,range:5,dice:'1d6',damageType:'',addAbility:true,notes:'',...areaSettings({})});
export const newItem = (): Item => ({id:uid(),name:'',quantity:1,weight:0,notes:''});
export const newSpell = (): Spell => ({id:uid(),name:'',level:0,school:'',range:'',castingTime:'',duration:'',components:'',prepared:true,concentration:false,ritual:false,effect:'',dice:'',resolution:'manual',rangeFeet:0,actionKind:'action',saveAbility:'dex',halfOnSave:false,damageType:'',maxTargets:1,upcastDice:'',upcastTargets:0,addSpellAbility:false,condition:'',conditionRounds:1,...areaSettings({})});

export function defaultData(): CharacterData {
  return {
    version:1,race:'',characterClass:'',subclass:'',background:'',alignment:'',size:'Средний',level:1,xp:0,portrait:'',
    abilities:{str:10,dex:10,con:10,int:10,wis:10,cha:10},saves:{str:false,dex:false,con:false,int:false,wis:false,cha:false},skills:{},
    ac:10,speed:30,initiativeBonus:0,hp:10,maxHp:10,tempHp:0,hitDie:'d8',hitDiceMax:1,hitDiceRemaining:1,inspiration:false,
    deathSuccess:0,deathFailure:0,conditions:'',resistances:'',vulnerabilities:'',immunities:'',attacks:[],inventory:[],coins:{cp:0,sp:0,ep:0,gp:0,pp:0},
    spellAbility:'wis',spellBonus:0,spellDcBonus:0,slots:Array.from({length:9},()=>({max:0,remaining:0})),spells:[],
    features:'',proficiencies:'',languages:'',traits:'',ideals:'',bonds:'',flaws:'',biography:'',notes:''
  };
}
function record(x:unknown): Record<string,unknown> { return x && typeof x==='object' && !Array.isArray(x) ? x as Record<string,unknown> : {}; }
function txt(x:unknown, max=3000):string { return typeof x==='string' ? x.slice(0,max) : ''; }
function ability(x:unknown):Ability { return ABILITIES.some(a=>a.key===x) ? x as Ability : 'str'; }
function weight(x:unknown):number { const n=Number(x); return Number.isFinite(n) ? Math.min(100000, Math.max(0,n)) : 0; }
function list(x:unknown):Record<string,unknown>[] {return Array.isArray(x)? x.slice(0,100).map(record):[];}
function rowId(x:unknown):string {return typeof x==='string' && x ? x.slice(0,80) : uid();}

export function normalizeData(raw: unknown): CharacterData {
  const x=record(raw), d=defaultData();
  const strings = ['race','characterClass','subclass','background','alignment','conditions','resistances','vulnerabilities','immunities','features','proficiencies','languages','traits','ideals','bonds','flaws','biography','notes'] as const;
  for (const k of strings) d[k]=txt(x[k], ['race','characterClass','subclass','background','alignment'].includes(k)?100:3000);
  d.size=SIZES.includes(x.size as typeof SIZES[number])?String(x.size):d.size;
  d.level=bounded(x.level??1,1,20,1); d.xp=bounded(x.xp??0,0,999999999);
  d.portrait=typeof x.portrait==='string' && /^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(x.portrait) && x.portrait.length<=220000?x.portrait:'';
  for (const a of ABILITIES) {
    d.abilities[a.key]=bounded(record(x.abilities)[a.key]??10,1,30,10);
    d.saves[a.key]=record(x.saves)[a.key]===true;
  }
  for (const [key] of SKILLS) {
    const value=record(x.skills)[key]; d.skills[key]=[0,0.5,1,2].includes(value as number)?value as SkillRank:0;
  }
  d.ac=bounded(x.ac??10,0,99); d.speed=bounded(x.speed??30,0,999);
  d.initiativeBonus=bounded(x.initiativeBonus??0,-30,30);
  d.maxHp=bounded(x.maxHp??10,1,9999); d.hp=bounded(x.hp??d.maxHp,0,d.maxHp); d.tempHp=bounded(x.tempHp??0,0,9999);
  d.hitDie=['d6','d8','d10','d12'].includes(String(x.hitDie))?String(x.hitDie):'d8';
  d.hitDiceMax=bounded(x.hitDiceMax??d.level,0,99); d.hitDiceRemaining=bounded(x.hitDiceRemaining??d.hitDiceMax,0,d.hitDiceMax);
  d.inspiration=x.inspiration===true;
  d.deathSuccess=bounded(x.deathSuccess??0,0,3);d.deathFailure=bounded(x.deathFailure??0,0,3);
  d.attacks=list(x.attacks).map(a=>({id:rowId(a.id),name:txt(a.name,100),ability:ability(a.ability),proficient:a.proficient===true,bonus:bounded(a.bonus??0,-30,30),range:bounded(a.range??5,0,9999),dice:txt(a.dice,50),damageType:txt(a.damageType,100),addAbility:a.addAbility===true,notes:txt(a.notes,500),...areaSettings(a)}));
  d.inventory=list(x.inventory).map(a=>({id:rowId(a.id),name:txt(a.name,100),quantity:bounded(a.quantity??1,0,99999),weight:weight(a.weight),notes:txt(a.notes,500)}));
  for(const k of Object.keys(d.coins) as (keyof CharacterData['coins'])[]) d.coins[k]=bounded(record(x.coins)[k]??0,0,99999999);
  d.spellAbility=x.spellAbility===undefined?'wis':ability(x.spellAbility); d.spellBonus=bounded(x.spellBonus??0,-30,30); d.spellDcBonus=bounded(x.spellDcBonus??0,-30,30);
  d.slots=Array.from({length:9},(_,i)=>{const s=record(Array.isArray(x.slots)?x.slots[i]:null);const max=bounded(s.max??0,0,99);return {max,remaining:bounded(s.remaining??0,0,max)};});
  d.spells=list(x.spells).map(s=>({id:rowId(s.id),name:txt(s.name,100),level:bounded(s.level??0,0,9),school:txt(s.school,100),range:txt(s.range,100),castingTime:txt(s.castingTime,100),duration:txt(s.duration,100),components:txt(s.components,200),prepared:s.prepared===true,concentration:s.concentration===true,ritual:s.ritual===true,effect:txt(s.effect,3000),dice:txt(s.dice,50),resolution:s.resolution==='attack'||s.resolution==='save'||s.resolution==='heal'||s.resolution==='effect'?s.resolution:'manual',rangeFeet:bounded(s.rangeFeet??0,0,9999),actionKind:s.actionKind==='bonus'?'bonus':'action',saveAbility:s.saveAbility===undefined?'dex':ability(s.saveAbility),halfOnSave:s.halfOnSave===true,damageType:txt(s.damageType,100),maxTargets:bounded(s.maxTargets??1,1,12,1),upcastDice:txt(s.upcastDice,50),upcastTargets:bounded(s.upcastTargets??0,0,12),addSpellAbility:s.addSpellAbility===true,condition:spellCondition(s.condition),conditionRounds:bounded(s.conditionRounds??1,0,1000,1),...areaSettings(s)}));
  return d;
}

export type DiceResult = { label:string; detail:string; total:number; id:string };
function die(sides:number):number {
  const v=new Uint32Array(1), limit=Math.floor(4294967296/sides)*sides;
  do {crypto.getRandomValues(v);} while(v[0]>=limit);
  return v[0]%sides+1;
}
export function d20Roll(label:string,bonus:number,mode:RollMode):DiceResult {
  const a=die(20), b=mode==='normal'?null:die(20);
  const chosen=b===null?a:mode==='advantage'?Math.max(a,b):Math.min(a,b);
  return {id:uid(),label,detail:b===null?'d20: '+chosen+' '+signed(bonus):'d20: '+a+' / '+b+' → '+chosen+' '+signed(bonus),total:chosen+bonus};
}
export function damageRoll(label:string,expression:string,extra=0):DiceResult {
  const m=expression.trim().match(/^(\d{0,2})d(4|6|8|10|12|20|100)(?:\s*([+-])\s*(\d{1,3}))?$/i);
  if(!m) throw new Error('Введите формулу, например 1d8+2 или 2d6.');
  const count=m[1]===''?1:Number(m[1]), sides=Number(m[2]);
  if(count<1 || count>50) throw new Error('Количество кубиков: от 1 до 50.');
  const values=Array.from({length:count},()=>die(sides));
  const bonus=(m[3]==='-'?-1:1)*Number(m[4]??0)+extra;
  return {id:uid(),label,detail:values.join(' + ')+' '+signed(bonus),total:Math.max(0, values.reduce((a,b)=>a+b,0)+bonus)};
}

