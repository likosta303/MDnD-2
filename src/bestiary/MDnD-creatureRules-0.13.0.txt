import { ABILITIES, SKILLS, SIZES, bounded, modifier, uid, damageRoll, areaSettings } from '../characters/characterRules';
import type { Ability, DiceResult, AreaSettings } from '../characters/characterRules';

export const CREATURE_TYPES = ['Аберрация','Зверь','Небожитель','Конструкт','Дракон','Элементаль','Фея','Исчадие','Великан','Гуманоид','Монстр','Слизь','Растение','Нежить','Другое'] as const;
export const CR_OPTIONS = ['0','1/8','1/4','1/2',...Array.from({length:30},(_,i)=>String(i+1))];
const XP_BY_CR = [10,25,50,100,200,450,700,1100,1800,2300,2900,3900,5000,5900,7200,8400,10000,11500,13000,15000,18000,20000,22000,25000,33000,41000,50000,62000,75000,90000,105000,120000,135000,155000];
export const DAMAGE_TYPES = ['Кислота','Дробящий','Холод','Огонь','Силовое поле','Электричество','Некротический','Колющий','Яд','Психический','Излучение','Режущий','Звук'] as const;
export const ACTION_KINDS = [
  {key:'trait',label:'Особенность'},
  {key:'action',label:'Действие'},
  {key:'bonus',label:'Бонусное действие'},
  {key:'reaction',label:'Реакция'},
  {key:'legendary',label:'Легендарное действие'},
  {key:'lair',label:'Действие логова'}
] as const;
export type ActionKind=typeof ACTION_KINDS[number]['key'];
export type Resolution='none'|'melee'|'ranged'|'save';
export type Damage={id:string;dice:string;type:string};
export type CreatureAction=AreaSettings & {id:string;name:string;kind:ActionKind;resolution:Resolution; attackBonus:number;reach:number;longRange:number;saveAbility:Ability;saveDC:number;halfOnSave:boolean;damages:Damage[];recharge:string;cost:number;description:string};
export type CreatureSpell={id:string;name:string;level:number;range:string;uses:string;effect:string};
export type SkillRank=0|1|2;
export type CreatureData={
  version:1;portrait:string;size:string;type:string;subtype:string;alignment:string;cr:string;xpOverride:number|null;
  abilities:Record<Ability,number>;saves:Record<Ability,boolean>;saveAdjustments:Record<Ability,number>;
  skills:Record<string,SkillRank>;skillAdjustments:Record<string,number>;
  ac:number;armor:string;maxHp:number;hitDice:string;speed:number;fly:number;swim:number;climb:number;burrow:number;hover:boolean;
  initiativeBonus:number;darkvision:number;blindsight:number;tremorsense:number;truesight:number;senses:string;languages:string;
  vulnerabilities:string;resistances:string;immunities:string;conditionImmunities:string;
  actions:CreatureAction[];legendaryActions:number;legendaryResistances:number;
  spellAbility:Ability;spellAttackAdjustment:number;spellDCAdjustment:number;spellSlots:number[];spells:CreatureSpell[];spellNotes:string;description:string;
};
export const crNumber=(cr:string):number=>cr==='1/8'?0.125:cr==='1/4'?0.25:cr==='1/2'?0.5:CR_OPTIONS.includes(cr)?Number(cr):0;
export const crProficiency=(cr:string):number=>2+Math.floor((Math.max(1,crNumber(cr))-1)/4);
export const crXP=(cr:string):number=>XP_BY_CR[Math.max(0,CR_OPTIONS.indexOf(cr))];
export const creatureXP=(d:CreatureData)=>d.xpOverride??crXP(d.cr);
export const creatureSave=(d:CreatureData,a:Ability)=>modifier(d.abilities[a])+(d.saves[a]?crProficiency(d.cr):0)+(d.saveAdjustments[a]??0);
export const creatureSkill=(d:CreatureData,key:string,a:Ability)=>modifier(d.abilities[a])+crProficiency(d.cr)*(d.skills[key]??0)+(d.skillAdjustments[key]??0);
export const creatureSpellAttack=(d:CreatureData)=>modifier(d.abilities[d.spellAbility])+crProficiency(d.cr)+d.spellAttackAdjustment;
export const creatureSpellDC=(d:CreatureData)=>8+modifier(d.abilities[d.spellAbility])+crProficiency(d.cr)+d.spellDCAdjustment;
export function actionDamage(label:string,formula:string):DiceResult{
  const raw=formula.trim();
  if(/^\d{1,4}$/.test(raw)){const total=Number(raw);return {id:uid(),label,detail:String(total),total};}
  return damageRoll(label,raw);
}
export function rechargeThreshold(raw:string):number|null{
  const value=raw.trim();
  if(value==='6')return 6;
  const m=value.match(/^([2-5])\s*[-–—]\s*6$/);
  return m?Number(m[1]):null;
}
export const newDamage=():Damage=>({id:uid(),dice:'1d6',type:'Дробящий'});
export const newAction=(kind:ActionKind):CreatureAction=>({id:uid(),name:'',kind,resolution:'none',attackBonus:2,reach:5,longRange:0,saveAbility:'dex',saveDC:10,halfOnSave:false,damages:[],recharge:'',cost:1,description:'',...areaSettings({})});
export const newCreatureSpell=():CreatureSpell=>({id:uid(),name:'',level:0,range:'',uses:'',effect:''});
export function defaultCreature():CreatureData{
  return {version:1,portrait:'',size:'Средний',type:'Гуманоид',subtype:'',alignment:'',cr:'0',xpOverride:null,
    abilities:{str:10,dex:10,con:10,int:10,wis:10,cha:10},saves:{str:false,dex:false,con:false,int:false,wis:false,cha:false},
    saveAdjustments:{str:0,dex:0,con:0,int:0,wis:0,cha:0},skills:{},skillAdjustments:{},
    ac:10,armor:'',maxHp:10,hitDice:'',speed:30,fly:0,swim:0,climb:0,burrow:0,hover:false,initiativeBonus:0,
    darkvision:0,blindsight:0,tremorsense:0,truesight:0,senses:'',languages:'',
    vulnerabilities:'',resistances:'',immunities:'',conditionImmunities:'',
    actions:[],legendaryActions:0,legendaryResistances:0,spellAbility:'wis',spellAttackAdjustment:0,spellDCAdjustment:0,spellSlots:Array(9).fill(0),spells:[],spellNotes:'',description:''};
}
function obj(v:unknown):Record<string,unknown>{return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};}
function text(v:unknown,max=3000):string{return typeof v==='string'?v.slice(0,max):'';}
function arr(v:unknown,max=100):Record<string,unknown>[]{return Array.isArray(v)?v.slice(0,max).map(obj):[];}
function validId(v:unknown):string{return typeof v==='string'&&v.trim()?v.slice(0,100):uid();}
function ability(v:unknown,fallback:Ability='str'):Ability{return ABILITIES.some(a=>a.key===v)?v as Ability:fallback;}
function kind(v:unknown):ActionKind{return ACTION_KINDS.some(a=>a.key===v)?v as ActionKind:'action';}
function resolution(v:unknown):Resolution{return ['none','melee','ranged','save'].includes(String(v))?v as Resolution:'none';}
export function normalizeCreature(raw:unknown):CreatureData{
  const x=obj(raw),d=defaultCreature();
  const strings=['subtype','alignment','armor','hitDice','senses','languages','vulnerabilities','resistances','immunities','conditionImmunities','spellNotes','description'] as const;
  for(const k of strings)d[k]=text(x[k],['subtype','alignment','armor','hitDice'].includes(k)?100:3000);
  d.size=SIZES.includes(x.size as typeof SIZES[number])?String(x.size):d.size;
  d.type=CREATURE_TYPES.includes(x.type as typeof CREATURE_TYPES[number])?String(x.type):d.type;
  d.cr=CR_OPTIONS.includes(String(x.cr))?String(x.cr):'0';
  d.xpOverride=x.xpOverride===null||x.xpOverride===undefined?null:bounded(x.xpOverride,0,999999999);
  d.portrait=typeof x.portrait==='string'&&/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(x.portrait)&&x.portrait.length<=220000?x.portrait:'';
  for(const a of ABILITIES){d.abilities[a.key]=bounded(obj(x.abilities)[a.key]??10,1,30);d.saves[a.key]=obj(x.saves)[a.key]===true;d.saveAdjustments[a.key]=bounded(obj(x.saveAdjustments)[a.key]??0,-30,30);}
  for(const [key] of SKILLS){const rank=obj(x.skills)[key];d.skills[key]=[0,1,2].includes(rank as number)?rank as SkillRank:0;d.skillAdjustments[key]=bounded(obj(x.skillAdjustments)[key]??0,-30,30);}
  d.ac=bounded(x.ac??10,0,99);d.maxHp=bounded(x.maxHp??10,1,99999);
  for(const key of ['speed','fly','swim','climb','burrow','darkvision','blindsight','tremorsense','truesight'] as const)d[key]=bounded(x[key]??d[key],0,9999);
  d.hover=x.hover===true;d.initiativeBonus=bounded(x.initiativeBonus??0,-30,30);
  d.legendaryActions=bounded(x.legendaryActions??0,0,99);d.legendaryResistances=bounded(x.legendaryResistances??0,0,99);
  d.actions=arr(x.actions).map(a=>({id:validId(a.id),name:text(a.name,100),kind:kind(a.kind),resolution:resolution(a.resolution),attackBonus:bounded(a.attackBonus??2,-30,30),reach:bounded(a.reach??5,0,9999),longRange:bounded(a.longRange??0,0,9999),saveAbility:ability(a.saveAbility,'dex'),saveDC:bounded(a.saveDC??10,0,99),halfOnSave:a.halfOnSave===true,damages:arr(a.damages,10).map(v=>({id:validId(v.id),dice:text(v.dice,50),type:text(v.type,100)})),recharge:text(a.recharge,100),cost:bounded(a.cost??1,1,99),description:text(a.description,3000),...areaSettings(a)}));
  d.spellAbility=ability(x.spellAbility,'wis');d.spellAttackAdjustment=bounded(x.spellAttackAdjustment??0,-30,30);d.spellDCAdjustment=bounded(x.spellDCAdjustment??0,-30,30);
  d.spellSlots=Array.from({length:9},(_,i)=>bounded(Array.isArray(x.spellSlots)?x.spellSlots[i]??0:0,0,99));
  d.spells=arr(x.spells).map(s=>({id:validId(s.id),name:text(s.name,100),level:bounded(s.level??0,0,9),range:text(s.range,100),uses:text(s.uses,100),effect:text(s.effect,3000)}));
  return d;
}

