import TokenSheet from './TokenSheet';
import { CONDITIONS, conditionName, hasCondition, incapacitated, effectiveSpeed, conditionInstances, exhausted6 } from '../characters/characterRules';
import type { ConditionCode, TokenEffects } from '../characters/characterRules';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { supabase, errorMessage } from '../services/supabase';
import { BASE_CELL, clamp } from './tableModel';
import type { Camera, GridConfig, MapConfig } from './tableModel';

type Kind = 'character' | 'creature';
type Team = 'ally' | 'neutral' | 'enemy';
type RangeShape='square'|'circle';
type AreaShape='none'|'sphere'|'cube'|'cone'|'line'|'rectangle';
type AreaZone={shape:Exclude<AreaShape,'none'>;col:number;row:number;originX:number;originY:number;length:number;width:number};
type Concentration={name:string;key:string;slot:number;duration?:string;area?:AreaZone|null;started_at:string};
type ConcentrationCheck={name:string;outcome:'success'|'failure'|'zero_hp'|'ended';die?:number;total?:number;dc?:number;event_id:string};
type Token = { id:string; kind:Kind; source_id:string; name:string; cells:number; col:number; row:number;
  team:Team; hp:number; max_hp:number; ac:number; speed:number; claimed_by:string|null; revision:number; death_successes:number;death_failures:number;stable:boolean;death_round:number|null;death_encounter:string|null;spell_slots:number[]|null;sheet_revision?:number;concentration?:Concentration|null;concentration_check?:ConcentrationCheck|null;effects?:TokenEffects };
type Initiative={die:number;modifier:number;total:number;dex:number};
type AttackKind='action'|'bonus';
type AttackOption={key:string;name:string;kind:AttackKind;range:number;cells:number;bonus:number;resolution?:"attack"|"save"|"manual"|"heal"|"effect";spellLevel?:number;saveAbility?:string;saveDC?:number;halfOnSave?:boolean;maxTargets?:number;upcastTargets?:number;upcastDice?:string;abilityExtra?:number;rangeShape?:RangeShape;areaShape?:AreaShape;areaFeet?:number;areaWidthFeet?:number;concentration?:boolean;duration?:string;condition?:ConditionCode|null;conditionRounds?:number;damages:{formula:string;type:string;extra:number}[]};
type SpellTargetResult={id:string;name:string;status:string;die?:number;total?:number;dc?:number;critical?:boolean;half?:boolean;apply?:boolean;amount?:number;hp?:number;condition?:ConditionCode;condition_applied?:boolean};
type ActionReport={stage:'manual'|'hit'|'miss'|'damage'|'cancelled'|'save_success'|'save_fail'|'death_save'|'spell_checks'|'spell_result';source_name:string;target_name?:string;name:string;
  die?:number;total?:number;ac?:number;critical?:boolean;damage?:number;hp?:number;target?:string;dc?:number;outcome?:string;spell_batch?:boolean;area_attack?:boolean;rolled_damage?:number;resolution?:string;slot?:number;amount?:number;targets?:SpellTargetResult[];area?:AreaZone};
type TurnAction='manual_action'|'manual_bonus'|'attack'|'damage'|'cancel'|'death_save';
type Combat={session_id:string;encounter_id:string|null;phase:'idle'|'initiative'|'active';participants:string[];
  initiatives:Record<string,Initiative>;turn_order:string[];active_token:string|null;round_no:number;spent_cells:number;diagonal_steps:number;revision:number;action_used:boolean;bonus_used:boolean;pending_attack:ActionReport|null;last_action:ActionReport|null};
type CombatAction='prepare'|'toggle'|'roll'|'begin'|'next'|'end';
const emptyCombat=(sessionId:string):Combat=>({session_id:sessionId,encounter_id:null,phase:'idle',participants:[],initiatives:{},turn_order:[],active_token:null,round_no:0,spent_cells:0,diagonal_steps:0,revision:0,action_used:false,bonus_used:false,pending_attack:null,last_action:null});
function localDieColor(key:string,fallback:string){
  try{const value=localStorage.getItem(key);return value&&/^#[0-9a-f]{6}$/i.test(value)?value:fallback;}catch{return fallback;}
}
const cellsLeft=(token:Token,combat:Combat)=>token.hp<=0?0:Math.max(0,Math.floor(effectiveSpeed(token.effects,token.speed)/5)-combat.spent_cells);
const moveMultiplier=(t:Token)=>hasCondition(t.effects,'prone')?2:1;
type CellPoint={col:number;row:number};
type MovePreview=CellPoint&{id:string;cost:number;diagonals:number;combatRevision:number};
function movementDisplay(combat:Combat,token:Token|undefined,preview:MovePreview|null){
  const current=!!token&&combat.phase==='active'&&combat.active_token===token.id;
  const staged=current&&preview?.id===token.id&&Number(preview.combatRevision)===Number(combat.revision)?preview:null;
  const spent=current?combat.spent_cells+(staged?.cost??0):0;
  const total=token?Math.floor(effectiveSpeed(token.effects,token.speed)/5)*5:0;
  const remaining=token&&token.hp>0?Math.max(0,total-spent*5):0;
  return {spent:spent*5,total,remaining,nextDiagonal:(combat.diagonal_steps+(staged?.diagonals??0))%2?10:5,
    segment:(staged?.cost??0)*5};
}

// Cost in five-foot units. Count alternating diagonal steps across the entire turn.
export function movementCost(a:CellPoint,b:CellPoint,previousDiagonals:number){
  const dx=Math.abs(a.col-b.col),dy=Math.abs(a.row-b.row);
  return Math.max(dx,dy)+Math.floor((Math.min(dx,dy)+(previousDiagonals%2))/2);
}
function fearAllowsMove(token:Token,start:CellPoint,end:CellPoint,tokens:Token[]):boolean {
 const dx=end.col-start.col,dy=end.row-start.row,steps=Math.max(Math.abs(dx),Math.abs(dy));
 if(!steps)return true;
 const dist=(p:CellPoint,t:Token)=>Math.max(0,t.col-p.col-token.cells+1,p.col-t.col-t.cells+1)**2+Math.max(0,t.row-p.row-token.cells+1,p.row-t.row-t.cells+1)**2;
 for(const e of conditionInstances(token.effects,'frightened')){
   const src=tokens.find(t=>t.id===e.source&&t.id!==token.id);if(!src)continue;
   let prev=dist(start,src);
   for(let i=1;i<=steps;i++){const d=dist({col:start.col+Math.sign(dx)*Math.round(Math.abs(dx)*i/steps),row:start.row+Math.sign(dy)*Math.round(Math.abs(dy)*i/steps)},src);if(d<prev)return false;prev=d;}
 }
 return true;
}
export function limitMovement(a:CellPoint,b:CellPoint,allowance:number,previousDiagonals:number):CellPoint{
  if(movementCost(a,b,previousDiagonals)<=allowance)return b;
  const dx=b.col-a.col,dy=b.row-a.row,steps=Math.max(Math.abs(dx),Math.abs(dy));
  if(!steps)return a;
  let last={col:a.col,row:a.row};
  for(let i=1;i<=Math.min(steps,allowance);i++){
    const point={col:a.col+Math.sign(dx)*Math.round(Math.abs(dx)*i/steps),
      row:a.row+Math.sign(dy)*Math.round(Math.abs(dy)*i/steps)};
    if(movementCost(a,point,previousDiagonals)>allowance)break;
    last=point;
  }
  return last;
}
// Range is measured using cell centres. For a circle, the caster is the centre;
// radius = half its token width + the configured reach (in cells).
type RangeFootprint=Pick<Token,'col'|'row'|'cells'>;
export function attackDistance(a:RangeFootprint,b:RangeFootprint,shape:RangeShape='square'){
  if(shape!=='circle')return Math.max(0,b.col-(a.col+a.cells-1),a.col-(b.col+b.cells-1),b.row-(a.row+a.cells-1),a.row-(b.row+b.cells-1));
  const x=a.col+a.cells/2,y=a.row+a.cells/2;
  const nearX=Math.max(b.col,Math.min(b.col+b.cells-1,Math.round(x-.5)))+.5;
  const nearY=Math.max(b.row,Math.min(b.row+b.cells-1,Math.round(y-.5)))+.5;
  return Math.max(0,Math.ceil(Math.sqrt((nearX-x)**2+(nearY-y)**2)-a.cells/2));
}
export type AttackOutlineStyle='solid'|'dashed'|'dotted'|'none';
export type AttackPaint={
  fill:string; fillOpacity:number; outline:string; outlineOpacity:number;
  outlineWidth:number; outlineStyle:AttackOutlineStyle;
};
export type AttackAppearance={range:AttackPaint;area:AttackPaint};
export const ATTACK_APPEARANCE_KEY='mdnd-attack-appearance-v1';
export function defaultAttackAppearance():AttackAppearance{
  return {
    range:{fill:'#6caad5',fillOpacity:7,outline:'#6caad5',outlineOpacity:100,outlineWidth:2,outlineStyle:'dashed'},
    area:{fill:'#dda343',fillOpacity:33,outline:'#ffd17c',outlineOpacity:60,outlineWidth:2,outlineStyle:'solid'}
  };
}
export function normalizeAttackAppearance(raw:unknown):AttackAppearance{
  const defaults=defaultAttackAppearance();
  const record=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
  const num=(x:unknown,min:number,max:number,fallback:number)=>typeof x==='number'&&Number.isFinite(x)?Math.max(min,Math.min(max,Math.round(x))):fallback;
  const hex=(x:unknown,fallback:string)=>typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x)?x.toLowerCase():fallback;
  const paint=(x:unknown,fallback:AttackPaint):AttackPaint=>{
    const v=record(x);
    return {
      fill:hex(v.fill,fallback.fill),fillOpacity:num(v.fillOpacity,0,100,fallback.fillOpacity),
      outline:hex(v.outline,fallback.outline),outlineOpacity:num(v.outlineOpacity,0,100,fallback.outlineOpacity),
      outlineWidth:num(v.outlineWidth,1,6,fallback.outlineWidth),
      outlineStyle:v.outlineStyle==='solid'||v.outlineStyle==='dashed'||v.outlineStyle==='dotted'||v.outlineStyle==='none'?v.outlineStyle:fallback.outlineStyle
    };
  };
  const v=record(raw);return {range:paint(v.range,defaults.range),area:paint(v.area,defaults.area)};
}
export function readAttackAppearance():AttackAppearance{
  try{return normalizeAttackAppearance(JSON.parse(localStorage.getItem(ATTACK_APPEARANCE_KEY)??'null'));}
  catch{return defaultAttackAppearance();}
}
export function saveAttackAppearance(value:AttackAppearance){
  try{localStorage.setItem(ATTACK_APPEARANCE_KEY,JSON.stringify(normalizeAttackAppearance(value)));}catch{}
}
export function attackPaintCss(p:AttackPaint):React.CSSProperties{
  const rgba=(color:string,alpha:number)=>color+Math.round(alpha*255/100).toString(16).padStart(2,'0');
  return {
    backgroundColor:rgba(p.fill,p.fillOpacity),borderColor:rgba(p.outline,p.outlineOpacity),
    borderStyle:p.outlineStyle,borderWidth:p.outlineStyle==='none'?0:p.outlineWidth
  };
}
export function attackPaintSvg(p:AttackPaint,cell:number){
  const w=p.outlineWidth/cell;
  const dash=p.outlineStyle==='dashed'?(3*w)+' '+(2*w):p.outlineStyle==='dotted'?(0.01*w)+' '+(2.5*w):undefined;
  return {
    fill:p.fill,fillOpacity:p.fillOpacity/100,stroke:p.outlineStyle==='none'?'none':p.outline,
    strokeOpacity:p.outlineOpacity/100,strokeWidth:w,strokeDasharray:dash,
    strokeLinecap:(p.outlineStyle==='dotted'?'round':'butt') as 'round'|'butt',strokeLinejoin:'round' as const
  };
}
type Source = { id:string; name:string };
type Props = { sessionId:string; master:boolean; map:MapConfig|null; grid:GridConfig|undefined; camera:Camera;
  size:{width:number;height:number}; panel:HTMLDivElement|null; leftOpen:boolean; onRightOpen:()=>void; onSheetDirty:(dirty:boolean)=>void; disabled:boolean; ready:boolean; appearance:AttackAppearance };
type Drag = { id:string; pointerId:number; startX:number; startY:number; col:number; row:number;
  revision:number; zoom:number; angle:number; cell:number; nextCol:number; nextRow:number };
type Change = 'add'|'move'|'claim'|'release'|'remove'|'team'|'hp'|'restore_slots';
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
// A configured area reaches to the far edge of its final cell.
// One grid cell is 5 ft, so directional length / sphere radius gains 0.5 cells.
export function areaExtent(z:AreaZone){
  return z.length+((z.shape==='line'||z.shape==='cone'||z.shape==='sphere')?0.5:0);
}
export function areaContains(z:AreaZone,col:number,row:number){
  const x=col+.5,y=row+.5,eps=1e-6,length=areaExtent(z);
  if(z.shape==='sphere')return (x-z.col-.5)**2+(y-z.row-.5)**2<=length*length+eps;
  if(z.shape==='cube'||z.shape==='rectangle')return x>=z.col&&y>=z.row&&x<z.col+z.length&&y<z.row+(z.shape==='cube'?z.length:z.width);
  const dx=z.col+.5-z.originX,dy=z.row+.5-z.originY,mag=Math.hypot(dx,dy);
  if(mag<eps)return false;
  const proj=((x-z.originX)*dx+(y-z.originY)*dy)/mag;
  const perp=Math.abs((x-z.originX)*dy-(y-z.originY)*dx)/mag;
  return proj>eps&&proj<=length+eps&&perp<=(z.shape==='cone'?proj/2:z.width/2)+eps;
}
function areaToken(z:AreaZone,t:Token){
  for(let x=t.col;x<t.col+t.cells;x++)for(let y=t.row;y<t.row+t.cells;y++)if(areaContains(z,x,y))return true;
  return false;
}
function ZoneOverlay({zone:z,origin,kind,paint}:{zone:AreaZone;origin:{x:number;y:number;cell:number};kind:'preview'|'active';paint:AttackPaint}){
  if(!Number.isFinite(z.length)||z.length<1||z.length>24||!Number.isFinite(z.width)||z.width<1||z.width>24)return null;
  const directional=z.shape==='cone'||z.shape==='line';
  const length=areaExtent(z);
  const pad=Math.ceil(length+z.width/2)+2;
  const left=directional?Math.floor(z.originX)-pad:z.col-pad;
  const top=directional?Math.floor(z.originY)-pad:z.row-pad;
  const side=pad*2+1;
  const ox=z.originX-left,oy=z.originY-top;
  const dx=z.col+.5-z.originX,dy=z.row+.5-z.originY,mag=Math.hypot(dx,dy);
  let shape:React.ReactNode;
  if(z.shape==='sphere')shape=<circle cx={z.col+.5-left} cy={z.row+.5-top} r={length}/>;
  else if(z.shape==='cube'||z.shape==='rectangle')shape=<rect x={z.col-left} y={z.row-top} width={z.length} height={z.shape==='cube'?z.length:z.width}/>;
  else if(mag>1e-6){
    const ux=dx/mag,uy=dy/mag,half=(z.shape==='cone'?length:z.width)/2;
    const ex=ox+ux*length,ey=oy+uy*length,px=-uy*half,py=ux*half;
    shape=<polygon points={z.shape==='cone'?[ [ox,oy],[ex+px,ey+py],[ex-px,ey-py] ].map(p=>p.join(',')).join(' '):[[ox+px,oy+py],[ex+px,ey+py],[ex-px,ey-py],[ox-px,oy-py]].map(p=>p.join(',')).join(' ')}/>;
  }
  return <svg aria-hidden="true" className={'mdnd-area-zone '+kind} viewBox={'0 0 '+side+' '+side} style={{left:origin.x+left*origin.cell,top:origin.y+top*origin.cell,width:side*origin.cell,height:side*origin.cell}}><g {...attackPaintSvg(paint,origin.cell)}>{shape}</g></svg>;
}
function concentrationText(t:Token){
  const c=t.concentration_check;
  if(!c)return '';
  return c.name+' · '+(c.outcome==='success'?'концентрация сохранена':c.outcome==='failure'?'концентрация потеряна':c.outcome==='zero_hp'?'концентрация завершена при 0 HP':'концентрация завершена')+(c.total!=null?' ('+c.total+' / '+c.dc+')':'');
}
const style=`
.mdnd-tokens{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1}
.mdnd-token-world{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0}
.vtt-table .mdnd-token{position:absolute;display:block;border:0;min-width:0;min-height:0;padding:0;margin:0;border-radius:0;background:transparent!important;touch-action:none;user-select:none;pointer-events:none}
.vtt-table .mdnd-token[data-control="yes"]{pointer-events:auto;cursor:grab}
.vtt-table .mdnd-token[data-control="yes"]:active{cursor:grabbing}
.mdnd-area-zone{position:absolute;pointer-events:none;overflow:visible;z-index:0}
.mdnd-area-picker{position:absolute;inset:0;z-index:4;pointer-events:auto;touch-action:none;cursor:crosshair}
.mdnd-concentration-notice{position:absolute;z-index:7;bottom:calc(144px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);max-width:min(90vw,390px);width:max-content;background:#352641ed;color:#f4e8ff;border:1px solid #ab8ad7;border-radius:10px;padding:9px 12px;display:grid;gap:5px;font-size:12px;pointer-events:none;box-shadow:0 6px 18px #0006}
.mdnd-concentration-badge{position:absolute;right:-5px;top:-7px;z-index:3;background:#503a73;color:#fff;border:1px solid #d8bbff;border-radius:7px;padding:3px 5px;line-height:1;pointer-events:none;font-weight:bold}
.mdnd-attack-range{position:absolute;pointer-events:none;box-sizing:border-box;z-index:0}
.vtt-table .mdnd-token[data-target="yes"]{pointer-events:auto;cursor:crosshair}
.mdnd-token[data-target="yes"] .mdnd-token-art{outline:3px dashed #ffad59;outline-offset:3px}
.mdnd-token[data-target-selected="yes"] .mdnd-token-art{outline:4px solid #ffd17d;outline-offset:4px}
.mdnd-action-ui{display:grid;gap:7px}
.mdnd-action-tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.vtt-table .mdnd-action-tabs button,.vtt-table .mdnd-action-ui button{font-size:12px;min-height:32px;padding:6px 9px}
.vtt-table .mdnd-action-tabs button[data-active="yes"]{background:#67522f;border-color:#d7b577}
.mdnd-action-ui select{width:100%;min-width:0;font-size:12px}
.mdnd-action-ui label{display:grid;gap:3px}
.mdnd-action-report{padding:7px 9px;border:1px solid #776143;background:#2e2930;border-radius:8px;font-size:12px;overflow-wrap:anywhere;color:#f0d6a8}
.mdnd-target-list{max-height:124px;overflow:auto;display:grid;gap:4px}
.mdnd-target-list label{display:flex;align-items:center;gap:7px;padding:5px;background:#312b38;border-radius:5px;font-size:12px}
.mdnd-target-list input{width:19px;height:19px;flex:none}
.mdnd-spell-details{display:grid;gap:3px;max-height:140px;overflow:auto;margin-top:5px}
.mdnd-action-ui small{font-size:11px;color:#d4cbd5}
.mdnd-token-art{position:absolute;inset:0;overflow:hidden;border:2.5px solid var(--team);border-radius:50%;box-shadow:0 0 12px var(--team);display:grid;place-items:center;background:#282330;color:#f4e1b7;font-weight:700;line-height:1}
.mdnd-token[data-selected="yes"] .mdnd-token-art{outline:3px solid #ffe4a6;outline-offset:2px}
.mdnd-token[data-turn="yes"] .mdnd-token-art{outline:3px solid #ffd36b;outline-offset:4px;box-shadow:0 0 16px #ffd36bb0,0 0 8px var(--team)}
.mdnd-combat-hud{position:absolute;z-index:3;top:calc(68px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100% - 110px);display:grid;justify-items:center;pointer-events:none}
.mdnd-combat-banner{position:relative;min-width:0;max-width:100%;pointer-events:none;padding:8px 12px;background:#211e27ed;border:1px solid #806b49;border-radius:10px;box-shadow:0 6px 18px #0006;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px;color:#ead3a4}
.mdnd-combat-banner .mdnd-combat-info{display:grid;gap:2px;min-width:0}
.mdnd-combat-info strong{color:#f2d59d;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mdnd-combat-info small{font-size:11px;color:#ddd1c1}
.vtt-table .mdnd-combat-banner button{font-size:12px;min-height:34px;padding:6px 9px;flex:none}
.mdnd-combat-list{display:grid;gap:6px}
.mdnd-combat-entry{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:6px;padding:7px 8px;background:#2b2531;border:1px solid #4b4051;border-radius:8px}
.mdnd-combat-entry[data-active="yes"]{border-color:#d9b97a;background:#3e3226}
.mdnd-combat-entry[data-included="no"]{opacity:.68}
.mdnd-combat-entry strong{overflow-wrap:anywhere}
.mdnd-combat-entry small{display:block}
.mdnd-combat-entry b{color:#e5c78d;font-size:19px}
.mdnd-combat-entry .mdnd-combat-actions{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap}
.vtt-table .mdnd-combat-entry button{font-size:12px;min-height:33px;padding:5px 8px;flex:1}
.mdnd-combat-panel .mdnd-combat-primary{background:#69522f;border-color:#b39a68;color:#fff2d5}
.mdnd-combat-notice{position:absolute;z-index:6;top:calc(132px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);background:#382b3b;border:1px solid #a26d82;color:#ffd5e2;border-radius:8px;padding:7px 10px;max-width:90vw;text-align:center;pointer-events:none}
.mdnd-effect-badges{position:absolute;left:0;top:0;transform:translateX(-100%);display:flex;flex-direction:column;gap:2px;pointer-events:none;line-height:1.15}
.mdnd-effect-badges i{font-style:normal;background:#292331;color:#f3dfb1;border:1px solid #9a865c;border-radius:4px;padding:2px 3px;font-weight:700;white-space:nowrap}
.mdnd-effects-panel label{display:grid;gap:5px}.mdnd-effects-panel label.vtt-check{display:flex;justify-content:flex-start}
.mdnd-effects-panel select,.mdnd-effects-panel input:not([type=checkbox]){min-width:0;max-width:100%;width:100%;box-sizing:border-box}
.mdnd-effect-row{display:flex;justify-content:space-between;gap:8px;align-items:center;border:1px solid #544a56;border-radius:8px;padding:8px;background:#2b2530}
.mdnd-effect-row div{display:grid;gap:3px;min-width:0}.mdnd-effect-row button{flex:none;font-size:12px;padding:7px 9px}
.mdnd-token-distance{position:absolute;top:100%;left:50%;transform:translateX(-50%);background:#211c29ef;border:1px solid #c4a97c;border-radius:5px;color:#f5deb1;font-weight:700;padding:2px 5px;white-space:nowrap;pointer-events:none}
.mdnd-token[data-down="yes"] .mdnd-token-art{filter:grayscale(1);opacity:.65}
.mdnd-token[data-stable="yes"] .mdnd-token-art{filter:none;opacity:.9}
.mdnd-token-departing{position:absolute;pointer-events:none;animation:mdnd-token-leave .6s ease-in forwards}
@keyframes mdnd-token-leave{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(.55)}}
@media(prefers-reduced-motion:reduce){.mdnd-token-departing{animation:none;opacity:0}}
.mdnd-token-life{position:absolute;bottom:calc(100% + 20px);left:50%;transform:translateX(-50%);background:#211c29ed;border:1px solid #8e7d64;color:#f5deb1;padding:2px 5px;border-radius:5px;white-space:nowrap;pointer-events:none;font-weight:bold}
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

export default function Tokens({sessionId,master,map,grid,camera,size,panel,leftOpen,onRightOpen,onSheetDirty,disabled,ready,appearance}:Props) {
  const [tokens,setTokens]=useState<Token[]>([]);
  const [effectCode,setEffectCode]=useState<ConditionCode>('poisoned');
  const [effectRounds,setEffectRounds]=useState('1');
  const [effectIndefinite,setEffectIndefinite]=useState(false);
  const [effectLevel,setEffectLevel]=useState(1);
  const [effectMessage,setEffectMessage]=useState('');
  const [effectSource,setEffectSource]=useState('');
  const [effectReach,setEffectReach]=useState('5');
  const sourceRequired=['grappled','charmed','frightened'].includes(effectCode);
  const permanentEffect=effectCode==='exhaustion'&&effectLevel===6;
  const previousTokens=useRef<Token[]>([]);
  const [departing,setDeparting]=useState<Token[]>([]);
  const [concentrationNotice,setConcentrationNotice]=useState<string[]>([]);
  const concentrationTimer=useRef<number|null>(null);
  const [combat,setCombat]=useState<Combat>(()=>emptyCombat(sessionId));
  const [combatReady,setCombatReady]=useState(false);
  const [combatReadError,setCombatReadError]=useState('');
  const [combatError,setCombatError]=useState('');
  const [combatBusy,setCombatBusy]=useState(false);
  const [attackKind,setAttackKind]=useState<AttackKind|null>(null);
  const [attackOptions,setAttackOptions]=useState<AttackOption[]>([]);
  const [attackKey,setAttackKey]=useState('');
  const [attackTarget,setAttackTarget]=useState('');
  const [spellTargets,setSpellTargets]=useState<string[]>([]);
  const [castSlot,setCastSlot]=useState<number|null>(null);
  const [areaPoint,setAreaPoint]=useState<CellPoint|null>(null);
  const [areaPicking,setAreaPicking]=useState(false);
  const [optionsLoading,setOptionsLoading]=useState(false);
  const [optionsError,setOptionsError]=useState('');
  const combatPending=useRef(false);
  const [portraits,setPortraits]=useState<Record<string,string>>({});
  const [userId,setUserId]=useState('');
  const [kind,setKind]=useState<Kind>('character');
  const [team,setTeam]=useState<Team>('ally');
  const [sources,setSources]=useState<Source[]>([]);
  const [source,setSource]=useState('');
  const [sourceBusy,setSourceBusy]=useState(false);
  const [sourceRefresh,setSourceRefresh]=useState(0);
  const [selected,setSelected]=useState('');
  const [rightOpen,setRightOpen]=useState(false);
  const [sheetDirty,setSheetDirty]=useState(false);
  const gesture=useRef<{id:string;pointerId:number;x:number;y:number;touch:boolean;timer:number|null;moved:boolean;opened:boolean}|null>(null);
  const dirtyRef=useRef(false);
  const setDirty=useCallback((value:boolean)=>{dirtyRef.current=value;setSheetDirty(value);onSheetDirty(value);},[onSheetDirty]);
  useEffect(()=>{if(rightOpen)onRightOpen();},[rightOpen,onRightOpen]);
  useEffect(()=>{if(leftOpen&&window.innerWidth<900)setRightOpen(false);},[leftOpen]);
  function openToken(id:string){
    if(selected!==id&&dirtyRef.current&&!window.confirm('Переключить токен без сохранения листа?'))return;
    if(selected!==id)setDirty(false);
    setSelected(id);setRightOpen(true);
  }
  function clearGesture(){if(gesture.current?.timer!=null)window.clearTimeout(gesture.current.timer);gesture.current=null;}
  useEffect(()=>()=>clearGesture(),[]);
  const [hpInput,setHpInput]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [readError,setReadError]=useState('');
  const [preview,setPreview]=useState<MovePreview|null>(null);
  const live=useRef(true),serial=useRef(0),busyRef=useRef(false);
  const drag=useRef<Drag|null>(null);
  const attempted=useRef(new Set<string>());
  const previousSheetVersions=useRef<Record<string,number|undefined>>({});
  const overlay=useRef<HTMLDivElement>(null);
  const origin=map&&grid?tokenOrigin(map,grid):null;
  const canOperate=ready&&!disabled&&!!userId;
  const selectedToken=tokens.find(t=>t.id===selected);
  const mine=tokens.find(t=>t.claimed_by===userId && !!userId);

  const activeToken=tokens.find(t=>t.id===combat.active_token);
  const shownMovement=movementDisplay(combat,activeToken,preview);
  const rolledCount=combat.participants.filter(id=>!!combat.initiatives[id]).length;
  const allRolled=combat.participants.length>0&&rolledCount===combat.participants.length;
  const canEndTurn=combat.phase==='active'&&(master||!!(activeToken&&activeToken.claimed_by===userId&&userId));
  const mayAct=combat.phase==='active'&&!!activeToken&&(master||(activeToken.kind==='character'&&activeToken.claimed_by===userId&&!!userId));
  const chosenAttack=attackOptions.find(a=>a.key===attackKey&&a.kind===attackKind);
  const isSpell=chosenAttack?.spellLevel!==undefined;
  const spellLevel=chosenAttack?.spellLevel??0;
  const slots=activeToken?.spell_slots??[];
  const availableLevels=spellLevel>0?Array.from({length:10-spellLevel},(_,i)=>spellLevel+i).filter(n=>(slots[n-1]??0)>0):[0];
  const selectedLevel=spellLevel===0?0:castSlot!==null&&castSlot>=spellLevel&&castSlot<=9?castSlot:(availableLevels[0]??spellLevel);
  const spellUnavailable=isSpell&&spellLevel>0&&(slots[selectedLevel-1]??0)<=0;
  const maxSpellTargets=Math.min(12,(chosenAttack?.maxTargets??1)+(chosenAttack?.upcastTargets??0)*Math.max(0,selectedLevel-spellLevel));
  const slotUsed=attackKind==='action'?combat.action_used:combat.bonus_used;
  const areaShape=chosenAttack?.areaShape==='rectangle'?'none':chosenAttack?.areaShape??'none';
  const rangeShape:RangeShape=chosenAttack?.rangeShape==='circle'?'circle':'square';
  const isArea=areaShape!=='none';
  const isAreaWeapon=isArea&&!isSpell;
  const areaWeaponHasFormula=!!chosenAttack?.damages.some(d=>d.formula.trim()!=='');
  const areaDirectional=areaShape==='cone'||areaShape==='line';
  const aiming=!!(mayAct&&activeToken&&activeToken.hp>0&&!incapacitated(activeToken.effects)&&chosenAttack&&(chosenAttack.resolution!=='manual'||isArea)&&!slotUsed&&!combat.pending_attack&&ready&&!disabled);
  const zone:AreaZone|null=aiming&&isArea&&areaPoint&&activeToken&&chosenAttack?{
    shape:areaShape as AreaZone['shape'],...areaPoint,originX:activeToken.col+activeToken.cells/2,originY:activeToken.row+activeToken.cells/2,
    length:(chosenAttack.areaFeet??15)/5,width:(chosenAttack.areaWidthFeet??5)/5
  }:null;
  const areaValid=!!(zone&&activeToken&&chosenAttack&&(areaDirectional?Math.hypot(zone.col+.5-zone.originX,zone.row+.5-zone.originY)>1e-6:
    attackDistance(activeToken,{col:zone.col,row:zone.row,cells:1},rangeShape)<=chosenAttack.cells));
  const areaTargets=zone&&areaValid&&activeToken&&chosenAttack&&chosenAttack.resolution!=='manual'?tokens.filter(t=>
    (!areaDirectional||t.id!==activeToken.id)&&(t.hp>0||(chosenAttack.resolution==='heal'&&t.kind==='character'&&!exhausted6(t.effects)))&&areaToken(zone,t)):[];
  const targetable=(t:Token)=>!!(aiming&&!isArea&&activeToken&&chosenAttack&&(
    isSpell&&chosenAttack.resolution==='effect'?t.hp>0:isSpell&&chosenAttack.resolution==='heal'?(!exhausted6(t.effects)&&(t.hp>0||t.kind==='character')):(t.id!==activeToken.id&&t.hp>0)
  )&&(chosenAttack.resolution==='heal'||chosenAttack.resolution==='effect'||!conditionInstances(activeToken.effects,'charmed').some(e=>e.source===t.id))&&attackDistance(activeToken,t,rangeShape)<=chosenAttack.cells);
  const targets=aiming?tokens.filter(targetable):[];
  const selectedTarget=targets.find(t=>t.id===attackTarget);
  const selectedSpellTargets=spellTargets.filter(id=>targets.some(t=>t.id===id)).slice(0,maxSpellTargets);
  function placeArea(e:ReactPointerEvent<HTMLDivElement>){
    if(!areaPicking||!origin||!overlay.current||!map)return;
    const rect=overlay.current.getBoundingClientRect();
    const p=localDelta(e.clientX-rect.left-size.width/2-camera.x,e.clientY-rect.top-size.height/2-camera.y,camera.zoom,map.rotation);
    setAreaPoint({col:cellIndex(Math.floor((p.x-origin.x)/origin.cell)),row:cellIndex(Math.floor((p.y-origin.y)/origin.cell))});
  }
  function chooseTarget(id:string){
    if(!isSpell){setAttackTarget(id);return;}
    setSpellTargets(old=>{
      const valid=old.filter(x=>targets.some(t=>t.id===x));
      if(valid.includes(id))return valid.filter(x=>x!==id);
      if(maxSpellTargets===1)return [id];
      return valid.length<maxSpellTargets?[...valid,id]:valid;
    });
  }
  useEffect(()=>{
    setAttackKind(null);setAttackKey('');setAttackTarget('');setSpellTargets([]);setCastSlot(null);setAreaPoint(null);setAreaPicking(false);setAttackOptions([]);setOptionsError('');
    if(!mayAct||!activeToken||activeToken.hp<=0){setOptionsLoading(false);return;}
    let stopped=false;setOptionsLoading(true);
    void supabase.rpc('vtt2_attack_options',{p_session:sessionId,p_token:activeToken.id}).then(({data,error})=>{
      if(stopped)return;
      if(error){setOptionsError(errorMessage(error));setAttackOptions([]);}
      else setAttackOptions(Array.isArray(data)?data as AttackOption[]:[]);
      setOptionsLoading(false);
    });
    return()=>{stopped=true;};
  },[sessionId,combat.encounter_id,combat.round_no,combat.active_token,mayAct,activeToken?.hp===0,activeToken?.sheet_revision]);

  function selectKind(kind:AttackKind){
    setCombatError('');setAttackKind(old=>old===kind?null:kind);setAttackKey('');setAttackTarget('');setSpellTargets([]);setCastSlot(null);setAreaPoint(null);setAreaPicking(false);
  }
  const applyCombat=useCallback((row:Combat|null)=>{
    const next=row??emptyCombat(sessionId);
    if(next.session_id!==sessionId)return;
    setCombat(old=>Number(next.revision)>=Number(old.revision)?next:old);
    setCombatReady(true);setCombatReadError('');
  },[sessionId]);
  const refreshCombat=useCallback(async()=>{
    try{
      const {data,error}=await supabase.from('vtt_combat_states').select('session_id,encounter_id,phase,participants,initiatives,turn_order,active_token,round_no,spent_cells,diagonal_steps,revision,action_used,bonus_used,pending_attack,last_action').eq('session_id',sessionId).maybeSingle();
      if(error)throw error;
      if(live.current)applyCombat(data as Combat|null);
    }catch(e){if(live.current)setCombatReadError(errorMessage(e));}
  },[applyCombat,sessionId]);
  useEffect(()=>{
    let stopped=false;
    const read=()=>{if(!stopped&&!document.hidden)void refreshCombat();};
    const channel=supabase.channel('combat-'+sessionId+'-'+crypto.randomUUID())
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'vtt_combat_states',filter:'session_id=eq.'+sessionId},event=>{if(!stopped)applyCombat(event.new as Combat);})
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'vtt_combat_states',filter:'session_id=eq.'+sessionId},event=>{if(!stopped)applyCombat(event.new as Combat);})
      .subscribe(status=>{if(status==='SUBSCRIBED')read();});
    void refreshCombat();
    const timer=window.setInterval(read,2000);
    document.addEventListener('visibilitychange',read);
    return()=>{stopped=true;window.clearInterval(timer);document.removeEventListener('visibilitychange',read);void supabase.removeChannel(channel);};
  },[sessionId,applyCombat,refreshCombat]);

  async function combatChange(action:CombatAction,token?:string){
    if(!combatReady||combatPending.current||!userId||disabled)return;
    combatPending.current=true;setCombatBusy(true);setCombatError('');
    try{
      const {data,error}=await supabase.rpc('vtt2_change_combat',{
        p_session:sessionId,p_action:action,p_token:token??null,p_encounter:combat.encounter_id,p_revision:combat.revision,
        p_die_color:localDieColor('mdnd-die-color','#6856a0'),p_number_color:localDieColor('mdnd-die-number','#ffffff')
      });
      if(error)throw error;
      if(live.current&&data)applyCombat((Array.isArray(data)?data[0]:data) as Combat);
    }catch(e){if(live.current)setCombatError(errorMessage(e));}
    finally{if(live.current){await refreshCombat();setCombatBusy(false);}combatPending.current=false;}
  }

  async function turnAction(action:TurnAction,option?:string,target?:string){
    if(!mayAct||!combatReady||combatPending.current||!userId||disabled)return;
    combatPending.current=true;setCombatBusy(true);setCombatError('');
    try{
      const {data,error}=await supabase.rpc('vtt2_turn_action',{
        p_session:sessionId,p_action:action,p_encounter:combat.encounter_id,p_revision:combat.revision,
        p_option:option??null,p_target:target??null,p_die_color:localDieColor('mdnd-die-color','#6856a0'),
        p_number_color:localDieColor('mdnd-die-number','#ffffff')
      });
      if(error)throw error;
      if(live.current&&data)applyCombat((Array.isArray(data)?data[0]:data) as Combat);
      if(live.current){setAttackKind(null);setAttackKey('');setAttackTarget('');setSpellTargets([]);setCastSlot(null);setAreaPoint(null);setAreaPicking(false);}
    }catch(e){if(live.current)setCombatError(errorMessage(e));}
    finally{if(live.current){await Promise.all([refreshCombat(),refresh()]);setCombatBusy(false);}combatPending.current=false;}
  }

  async function castSpell(action:'prepare'|'resolve'|'cancel'){
    if(!mayAct||!combatReady||combatPending.current||!userId||disabled)return;
    combatPending.current=true;setCombatBusy(true);setCombatError('');
    try{
      const {data,error}=await supabase.rpc('vtt2_cast_spell_v12',{
        p_session:sessionId,p_action:action,p_encounter:combat.encounter_id,p_revision:combat.revision,
        p_option:action==='prepare'?chosenAttack?.key??null:null,p_level:action==='prepare'?selectedLevel:null,
        p_targets:action==='prepare'&&!isArea&&chosenAttack?.resolution!=='manual'?selectedSpellTargets:[],
        p_area_col:action==='prepare'&&isArea?areaPoint?.col??null:null,p_area_row:action==='prepare'&&isArea?areaPoint?.row??null:null,
        p_die_color:localDieColor('mdnd-die-color','#6856a0'),p_number_color:localDieColor('mdnd-die-number','#ffffff')
      });
      if(error)throw error;
      if(live.current&&data)applyCombat((Array.isArray(data)?data[0]:data) as Combat);
      if(live.current){setAttackKind(null);setAttackKey('');setAttackTarget('');setSpellTargets([]);setCastSlot(null);setAreaPoint(null);setAreaPicking(false);}
    }catch(e){if(live.current)setCombatError(errorMessage(e));}
    finally{if(live.current){await Promise.all([refreshCombat(),refresh()]);setCombatBusy(false);}combatPending.current=false;}
  }

  async function endConcentration(id:string){
    if(!userId||busyRef.current)return;
    busyRef.current=true;setBusy(true);setError('');
    try{
      const {error}=await supabase.rpc('vtt2_end_concentration',{p_session:sessionId,p_token:id});
      if(error)throw error;
    }catch(e){if(live.current)setError(errorMessage(e));}
    finally{if(live.current){await refresh();setBusy(false);}busyRef.current=false;}
  }

  const refresh=useCallback(async()=>{
    const seq=++serial.current;
    try {
      const { data,error }=await supabase.rpc('vtt2_list_tokens',{p_session:sessionId});
      if(error)throw error;
      if(!live.current||seq!==serial.current)return;
      const next=(data??[]) as Token[];
      const ids=new Set(next.map(t=>t.id));
      const removed=previousTokens.current.filter(t=>!ids.has(t.id));
      const updates=next.filter(t=>{
        const old=previousTokens.current.find(v=>v.id===t.id);
        return !!old&&!!t.concentration_check?.event_id&&old.concentration_check?.event_id!==t.concentration_check.event_id;
      });
      if(updates.length){
        setConcentrationNotice(updates.map(t=>t.name+' · '+concentrationText(t)));
        if(concentrationTimer.current!==null)window.clearTimeout(concentrationTimer.current);
        concentrationTimer.current=window.setTimeout(()=>{if(live.current)setConcentrationNotice([]);concentrationTimer.current=null;},5000);
      }
      previousTokens.current=next;
      if(removed.length){
        setDeparting(old=>[...old.filter(t=>!removed.some(r=>r.id===t.id)),...removed]);
        window.setTimeout(()=>{if(live.current)setDeparting(old=>old.filter(t=>!removed.some(r=>r.id===t.id)));},650);
      }
      setTokens(next);
      setReadError('');
      const missing=next.filter(t=>!attempted.current.has(t.id)||previousSheetVersions.current[t.id]!==t.sheet_revision).map(t=>t.id);
      previousSheetVersions.current=Object.fromEntries(next.map(t=>[t.id,t.sheet_revision]));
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
    live.current=true;previousTokens.current=[];setDeparting([]);setConcentrationNotice([]);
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
      if(concentrationTimer.current!==null){window.clearTimeout(concentrationTimer.current);concentrationTimer.current=null;}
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
      await Promise.all([refresh(),refreshCombat()]);
    }catch(e){if(live.current){setError(errorMessage(e));void refreshCombat();}}
    finally{busyRef.current=false;if(live.current){setBusy(false);setPreview(null);}}
  }
  async function changeEffect(token:Token,action:'add'|'remove'|'stand',code:ConditionCode,instance?:string){
    if(busyRef.current||combatPending.current||!canOperate)return;
    const rounds=effectIndefinite||permanentEffect?null:Number(effectRounds);
    if(action==='add'&&sourceRequired&&(!effectSource||effectSource===token.id))return;
    if(action==='add'&&code==='grappled'&&(!effectReach.trim()||!Number.isInteger(Number(effectReach))||Number(effectReach)<0||Number(effectReach)>120))return;
    if(action==='add'&&!effectIndefinite&&!permanentEffect&&(!effectRounds.trim()||!Number.isInteger(rounds)||rounds!<1||rounds!>1000))return;
    busyRef.current=true;setBusy(true);setEffectMessage('');
    try{
      const {data,error}=await supabase.rpc('vtt2_change_effect',{p_session:sessionId,p_token:token.id,p_action:action,p_code:code,p_rounds:action==='add'?rounds:null,p_level:effectLevel,p_source:action==='add'&&effectSource?effectSource:null,p_reach:action==='add'&&code==='grappled'?Number(effectReach):null,p_instance:instance??null});
      if(error)throw error;
      setEffectMessage(data?(action==='add'?'Состояние сохранено.':action==='stand'?'Токен встал.':'Состояние снято.'):'Состояние не применено: возможно, у цели иммунитет.');
      await Promise.all([refresh(),refreshCombat()]);
    }catch(e){if(live.current)setEffectMessage(errorMessage(e));}
    finally{busyRef.current=false;if(live.current)setBusy(false);}
  }
  useEffect(()=>{setEffectMessage('');setEffectSource('');},[selected]);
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
  function control(t:Token){
    if(!canOperate||!(master||(t.kind==='character'&&t.claimed_by===userId)))return false;
    if(t.hp<=0||effectiveSpeed(t.effects,t.speed)<5)return false;
    if(combat.phase==='idle')return true;
    return combat.phase==='active'&&combat.active_token===t.id&&t.hp>0&&cellsLeft(t,combat)>0;
  }
  function down(e:ReactPointerEvent<HTMLButtonElement>,t:Token){
    if(e.button!==0||gesture.current)return;
    e.preventDefault();e.stopPropagation();
    const g={id:t.id,pointerId:e.pointerId,x:e.clientX,y:e.clientY,touch:e.pointerType!=='mouse',timer:null as number|null,moved:false,opened:false};
    gesture.current=g;
    e.currentTarget.setPointerCapture(e.pointerId);
    if(g.touch)g.timer=window.setTimeout(()=>{if(gesture.current===g&&!g.moved){g.opened=true;drag.current=null;setPreview(null);openToken(t.id);}},450);
    if(!origin||!map||!control(t)||busyRef.current||drag.current)return;
    drag.current={id:t.id,pointerId:e.pointerId,startX:e.clientX,startY:e.clientY,col:t.col,row:t.row,
      revision:t.revision,zoom:camera.zoom,angle:map.rotation,cell:origin.cell,nextCol:t.col,nextRow:t.row};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e:ReactPointerEvent<HTMLButtonElement>){
    const g=gesture.current;
    if(g&&g.pointerId===e.pointerId){
      if(g.opened)return;
      if(Math.hypot(e.clientX-g.x,e.clientY-g.y)>7){g.moved=true;if(g.timer!==null){window.clearTimeout(g.timer);g.timer=null;}}
      if(!g.moved)return;
    }
    const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;
    e.preventDefault();e.stopPropagation();
    const token=tokens.find(t=>t.id===d.id);
    if(!token||!control(token)){drag.current=null;setPreview(null);return;}
    const delta=localDelta(e.clientX-d.startX,e.clientY-d.startY,d.zoom,d.angle);
    const desired={col:cellIndex(d.col+delta.x/d.cell),row:cellIndex(d.row+delta.y/d.cell)};
    const candidate=combat.phase==='active'?limitMovement({col:d.col,row:d.row},desired,Math.floor(cellsLeft(token,combat)/moveMultiplier(token)),combat.diagonal_steps):desired;
    const next=fearAllowsMove(token,{col:d.col,row:d.row},candidate,tokens)?candidate:{col:d.col,row:d.row};
    d.nextCol=next.col;d.nextRow=next.row;
    const start={col:d.col,row:d.row};
    setPreview({id:d.id,col:next.col,row:next.row,
      cost:combat.phase==='active'?movementCost(start,next,combat.diagonal_steps)*moveMultiplier(token):0,
      diagonals:Math.min(Math.abs(next.col-start.col),Math.abs(next.row-start.row)),
      combatRevision:combat.revision});
  }
  function end(e:ReactPointerEvent<HTMLButtonElement>,cancel=false){
    const g=gesture.current;
    if(g?.pointerId===e.pointerId){clearGesture();if(!cancel&&!g.moved&&!g.opened&&!g.touch)openToken(g.id);}
    const d=drag.current;if(!d||d.pointerId!==e.pointerId)return;
    drag.current=null;
    const token=tokens.find(t=>t.id===d.id);
    if(cancel||!token||!control(token)||(d.nextCol===d.col&&d.nextRow===d.row)){setPreview(null);return;}
    void change('move',{p_token:d.id,p_col:d.nextCol,p_row:d.nextRow,p_revision:d.revision});
  }
  useEffect(()=>{
    if(!canOperate){drag.current=null;setPreview(null);}
  },[canOperate,map?.path,origin?.cell,map?.rotation]);
  useEffect(()=>{
    drag.current=null;setPreview(null);
  },[combat.encounter_id,combat.phase,combat.active_token,combat.round_no,combat.spent_cells,combat.diagonal_steps]);

  const available=sources.filter(s=>kind==='creature'||!tokens.some(t=>t.kind==='character'&&t.source_id===s.id));
  const choices=master?tokens:tokens.filter(t=>t.kind==='character');
  const combatDisabled=combatBusy||!combatReady||!userId||disabled;
  const orderedTokens=(combat.phase==='active'?combat.turn_order:tokens.map(t=>t.id))
    .map(id=>tokens.find(t=>t.id===id)).filter((t):t is Token=>!!t);
  const conditionBlocked=!!activeToken&&(exhausted6(activeToken.effects)||activeToken.hp>0&&incapacitated(activeToken.effects));
  const actionBlocked=combatDisabled||busy||!ready||sheetDirty||conditionBlocked;
  const report=combat.last_action;
  const deathOutcomes:Record<string,string>={success:'Успех',failure:'Провал',stable:'Стабилизирован',recovered:'Восстановлено 1 HP',removed:'Токен выбыл'};
  const alreadySaved=activeToken?.death_encounter===combat.encounter_id&&activeToken?.death_round===combat.round_no;
  const abilityName:Record<string,string>={str:'СИЛ',dex:'ЛОВ',con:'ТЕЛ',int:'ИНТ',wis:'МДР',cha:'ХАР'};
  const spellStatus:Record<string,string>={heal:'Лечение',effect:'Эффект',hit:'Попадание',miss:'Промах',save_fail:'Спасбросок не пройден',save_success:'Спасбросок пройден',unavailable:'Цель недоступна'};
  const spellDetails=report?.targets?.length?<div className="mdnd-spell-details">{report.targets.map(t=><small key={t.id}>{t.name}: {spellStatus[t.status]??t.status}{t.die!=null?' · '+t.total+' / '+t.dc:''}{t.critical?' · крит.':''}{t.half?' · половина':''}{t.amount!==undefined?' · '+(report.resolution==='heal'?'+':'')+t.amount+' HP':''}{t.hp!==undefined?' (HP '+t.hp+')':''}{t.condition?' · '+conditionName(t.condition)+(t.condition_applied?' применено':' не применено'):''}</small>)}</div>:null;
  const resultText=report?report.stage==='spell_checks'?report.source_name+' · '+report.name+' · цели: '+(report.targets?.length??0):
    report.stage==='spell_result'?report.source_name+' · '+report.name+(report.rolled_damage!==undefined?' · выпало '+report.rolled_damage+', применено 0 HP':report.resolution==='manual'||report.resolution==='effect'?' · применено':' · '+(report.resolution==='heal'?'восстановлено ':'урон ')+(report.amount??0)+' HP'):
    report.stage==='death_save'?report.source_name+' · d20: '+report.die+' · '+(deathOutcomes[report.outcome??'']??''):
    report.stage==='save_success'||report.stage==='save_fail'?report.target_name+' · '+(report.stage==='save_success'?'Успех':'Провал')+' ('+report.total+' против Сл '+report.dc+')':
    report.stage==='manual'?report.source_name+' · '+report.name+' использовано':
    report.stage==='damage'?report.source_name+' → '+report.target_name+': урон '+report.damage+', HP '+report.hp:
    report.stage==='cancelled'?'Бросок урона отменён':
    report.source_name+' → '+report.target_name+' · '+(report.stage==='hit'?(report.critical?'Критическое попадание':'Попадание'):'Промах')+' ('+report.total+' против КД '+report.ac+')':'';
  const actionUi=mayAct&&combat.phase==='active'&&<div className="mdnd-action-ui">
    <div className="mdnd-action-report"><strong>Осталось {shownMovement.remaining} фт</strong></div>
    {conditionBlocked&&<small role="status">{exhausted6(activeToken?.effects)?'Истощение 6: токен остаётся на столе, действия и спасброски недоступны.':'Состояние не позволяет совершать действия. Можно завершить ход.'}</small>}
    {!combat.pending_attack&&resultText&&<div className="mdnd-action-report" role="status">{resultText}{spellDetails}</div>}

    {activeToken?.concentration&&<div className="mdnd-action-report"><small>◆ Концентрация: {activeToken.concentration.name}</small><button disabled={busy||combatBusy} onClick={()=>void endConcentration(activeToken.id)}>Завершить концентрацию</button></div>}
    {activeToken?.hp===0&&activeToken.kind==='character'&&!exhausted6(activeToken.effects)&&<><small>{activeToken.stable?'Стабилизирован · ожидает восстановления HP':`Успехи ${activeToken.death_successes??0}/3 · провалы ${activeToken.death_failures??0}/3`}</small>
      {!activeToken.stable&&<button disabled={actionBlocked||alreadySaved||!!combat.pending_attack} onClick={()=>void turnAction('death_save')}>{alreadySaved?'Спасбросок выполнен':'Спасбросок смерти · d20'}</button>}</>}
    <div className="mdnd-action-tabs">
      <button type="button" data-active={attackKind==='action'?'yes':'no'} disabled={actionBlocked||combat.action_used||!!combat.pending_attack||!activeToken?.hp} onClick={()=>selectKind('action')}>Д · {combat.action_used?'Использовано':'Действие'}</button>
      <button type="button" data-active={attackKind==='bonus'?'yes':'no'} disabled={actionBlocked||combat.bonus_used||!!combat.pending_attack||!activeToken?.hp} onClick={()=>selectKind('bonus')}>БД · {combat.bonus_used?'Использовано':'Бонусное'}</button>
    </div>
    {combat.pending_attack?<><small>{combat.pending_attack.name} · {combat.pending_attack.resolution==='heal'?'готово к лечению':'ожидает броска урона'}</small>
      {combat.pending_attack.spell_batch&&spellDetails}
      {combat.pending_attack.area_attack&&!combat.pending_attack.targets?.some(t=>t.apply===true)&&<small>Все цели избежали попадания. Бросок урона будет только показан в журнале, HP не изменятся.</small>}
      <div className="mdnd-action-tabs"><button className="mdnd-combat-primary" disabled={actionBlocked||!activeToken?.hp} onClick={()=>combat.pending_attack?.spell_batch?void castSpell('resolve'):void turnAction('damage')}>{combat.pending_attack.resolution==='heal'?'Бросить лечение':'Бросить урон'}</button>
      <button disabled={combatDisabled} onClick={()=>combat.pending_attack?.spell_batch?void castSpell('cancel'):void turnAction('cancel')}>Отменить эффект</button></div>
    </>:attackKind&&<>{optionsError&&<small role="alert">{optionsError}</small>}
      <label>Атака или заклинание<select value={attackKey} disabled={actionBlocked||optionsLoading} onChange={e=>{setAttackKey(e.target.value);setAttackTarget('');setSpellTargets([]);setCastSlot(null);setAreaPoint(null);setAreaPicking(false);}}>
        <option value="">{optionsLoading?'Загрузка…':'Выберите действие'}</option>
        {attackOptions.filter(a=>a.kind===attackKind).map(a=><option key={a.key} value={a.key}>{a.spellLevel!==undefined?'✦ ':''}{a.name} · {a.resolution==='manual'?'вручную':a.range+' фт'}{a.spellLevel!==undefined?' · ' +(a.spellLevel===0?'заговор':a.spellLevel+' ур.'):''}</option>)}</select></label>
      {chosenAttack&&<>
        <small>{chosenAttack.name}: {chosenAttack.resolution==='manual'?'Эффект вручную':chosenAttack.resolution==='heal'?'Лечение HP':chosenAttack.resolution==='effect'?'Состояние без броска':chosenAttack.resolution==='save'?'Спасбросок '+(abilityName[chosenAttack.saveAbility??'dex']??'ЛОВ')+' · Сл '+chosenAttack.saveDC+(chosenAttack.halfOnSave?' · половина при успехе':''):((chosenAttack.bonus>=0?'+':'')+chosenAttack.bonus+' к попаданию')} · {chosenAttack.damages.map(d=>d.formula).filter(Boolean).join(' + ')||'Формула не задана'}{isSpell&&chosenAttack.abilityExtra?' · мод. '+chosenAttack.abilityExtra:''}{isSpell&&selectedLevel>spellLevel&&chosenAttack.upcastDice?' + ('+chosenAttack.upcastDice+') × '+(selectedLevel-spellLevel):''}</small>
        {chosenAttack.condition&&<small>Состояние: {conditionName(chosenAttack.condition)} · {chosenAttack.conditionRounds===0?'до снятия':(chosenAttack.conditionRounds??1)+' раунд(ов)'}</small>}
        {isSpell&&spellLevel>0&&<label>Ячейка заклинания<select value={selectedLevel} disabled={actionBlocked} onChange={e=>{setCastSlot(Number(e.target.value));setSpellTargets([]);}}>
          {Array.from({length:10-spellLevel},(_,i)=>spellLevel+i).map(n=><option key={n} value={n} disabled={(slots[n-1]??0)<=0}>{n} ур. · осталось {slots[n-1]??0}</option>)}</select></label>}
        {spellUnavailable&&<small role="alert">Нет доступной ячейки выбранного уровня.</small>}
        {chosenAttack.concentration&&<small>Концентрация{activeToken?.concentration?' · заменит: '+activeToken.concentration.name:''}</small>}
        {(!areaDirectional&&(chosenAttack.resolution!=='manual'||isArea))&&<small>{rangeShape==='circle'?'Дальняя атака':'Ближняя атака'} · {chosenAttack.range} фт</small>}
        {isArea&&<><small>{areaShape==='sphere'?'Сфера':areaShape==='cube'?'Квадрат':areaShape==='cone'?'Конус':'Линия'} · {chosenAttack.areaFeet??15} фт{(areaShape==='line')?' × '+(chosenAttack.areaWidthFeet??5)+' фт':''}</small>
          <button disabled={actionBlocked} data-active={areaPicking?'yes':'no'} onClick={()=>{setAreaPicking(v=>!v);if(!areaPicking)setRightOpen(false);}}>{areaPicking?'Отменить выбор':areaPoint?'Переместить область':areaDirectional?'Выбрать направление':'Выбрать точку на карте'}</button>
          {areaPicking&&<small>Нажмите {areaDirectional?'в направлении заклинания':areaShape==='cube'?'на верхний левый угол':'в центр сферы'}; затем можно снова двигать карту. Если панель закрывает карту, сверните её.</small>}
          {areaPoint&&!areaValid&&<small role="alert">Точка вне дальности или направление не задано.</small>}
          {areaValid&&<small>В области: {chosenAttack.resolution==='manual'?'ручной эффект':areaTargets.length+' целей'}{areaTargets.length?' · '+areaTargets.map(t=>t.name).join(', '):''}</small>}
          {isAreaWeapon&&areaValid&&areaTargets.length===0&&<small role="alert">В области нет целей. Переместите область или измените направление.</small>}
          {isAreaWeapon&&!areaWeaponHasFormula&&<small role="alert">Укажите формулу урона оружия в листе токена и сохраните её.</small>}
        </>}
        {!isArea&&chosenAttack.resolution!=='manual'&&(isSpell?<><small>Цели: {selectedSpellTargets.length}/{maxSpellTargets} · нажми на токены или отметь в списке</small><div className="mdnd-target-list">{targets.length?targets.map(t=><label key={t.id}><input type="checkbox" checked={selectedSpellTargets.includes(t.id)} disabled={actionBlocked||(!selectedSpellTargets.includes(t.id)&&maxSpellTargets>1&&selectedSpellTargets.length>=maxSpellTargets)} onChange={()=>chooseTarget(t.id)}/><span>{t.name} · {t.hp}/{t.max_hp} HP · {activeToken?attackDistance(activeToken,t,rangeShape)*5:0} фт</span></label>):<small>Нет целей в радиусе.</small>}</div></>:<label>Цель<select value={selectedTarget?.id??''} disabled={actionBlocked} onChange={e=>setAttackTarget(e.target.value)}>
          <option value="">{targets.length?'Выберите на карте или в списке':'Нет целей в радиусе'}</option>{targets.map(t=><option value={t.id} key={t.id}>{t.name} · {activeToken?attackDistance(activeToken,t,rangeShape)*5:0} фт</option>)}
        </select></label>)}
        <button className="mdnd-combat-primary" disabled={actionBlocked||slotUsed||spellUnavailable||(chosenAttack.resolution==='effect'&&!chosenAttack.condition)||(isArea?(!areaValid||areaPicking||(isAreaWeapon&&(!areaTargets.length||!areaWeaponHasFormula))):(chosenAttack.resolution!=='manual'&&(isSpell?!selectedSpellTargets.length:!selectedTarget)))} onClick={()=>isSpell||isArea?void castSpell('prepare'):void turnAction('attack',chosenAttack.key,selectedTarget?.id)}>{chosenAttack.resolution==='manual'?'Применить заклинание':chosenAttack.resolution==='heal'?'Подготовить лечение':chosenAttack.resolution==='effect'?'Наложить состояние':chosenAttack.resolution==='save'?'Спасбросок '+(isSpell?'целей':'цели')+' · d20':'Бросить на попадание · d20'}</button>
      </>}
      <button disabled={actionBlocked||slotUsed} onClick={()=>void turnAction(attackKind==='action'?'manual_action':'manual_bonus')}>Отметить {attackKind==='action'?'действие':'бонусное действие'} без атаки</button>
    </>}
    {canEndTurn&&<button className="mdnd-combat-primary" disabled={combatDisabled||busy||!!combat.pending_attack} onClick={()=>void combatChange('next')}>{master?'Следующий ход':'Завершить ход'}</button>}
  </div>;
  const combatPanel=<details className="vtt-fold"><summary>Бой и инициатива</summary><section className="mdnd-combat-panel">
    {combatReadError&&<small role="alert">Состояние боя: {combatReadError}</small>}
    {combatError&&<small role="alert">{combatError}</small>}
    {!combatReady&&!combatReadError&&<small>Подключаем бой…</small>}
    {combat.phase==='idle'?<>
      {master?<button className="mdnd-combat-primary" disabled={combatDisabled||!tokens.length||!ready} onClick={()=>void combatChange('prepare')}>Начать бой</button>:<small>Мастер ещё не начал бой.</small>}
      {master&&!tokens.length&&<small>Сначала добавьте токены на карту.</small>}
    </>:<>
      {combat.phase==='initiative'?<small>Инициатива: {rolledCount}/{combat.participants.length}. {master?'Выберите участников и дождитесь бросков.':'Бросьте инициативу своего персонажа.'}</small>:
        <div className="mdnd-combat-info"><strong>Раунд {combat.round_no} · {activeToken?.name??'Участник'}</strong>
        <small>Осталось {shownMovement.remaining} фт</small></div>}
      {resultText&&<div className="mdnd-action-report" role="status">{resultText}{spellDetails}</div>}
      <div className="mdnd-combat-list">{orderedTokens.map(t=>{
        const included=combat.participants.includes(t.id),score=combat.initiatives[t.id],current=combat.active_token===t.id;
        const mayRoll=combat.phase==='initiative'&&included&&!score&&!exhausted6(t.effects)&&(master||(t.kind==='character'&&t.claimed_by===userId&&!!userId));
        return <div key={t.id} className="mdnd-combat-entry" data-active={current?'yes':'no'} data-included={included?'yes':'no'}>
          <div><strong>{current?'▶ ':''}{t.name}</strong><small>{exhausted6(t.effects)?'Истощение 6':!included?'Не участвует':score?('d20: '+score.die+' '+(score.modifier>=0?'+':'−')+' '+Math.abs(score.modifier)): 'Ожидает броска'}</small>{t.concentration&&<small>◆ {t.concentration.name}</small>}{t.concentration_check&&<small>{concentrationText(t)}</small>}</div>
          <b>{included&&score?score.total:'—'}</b>
          {combat.phase==='initiative'&&(master||mayRoll)&&<div className="mdnd-combat-actions">
            {mayRoll&&<button disabled={combatDisabled} onClick={()=>void combatChange('roll',t.id)}>Бросить d20</button>}
            {master&&<button disabled={combatDisabled||(!included&&exhausted6(t.effects))} onClick={()=>void combatChange('toggle',t.id)}>{included?'Исключить':'Включить'}</button>}
          </div>}
        </div>;
      })}</div>
      {master&&combat.phase==='initiative'&&<button className="mdnd-combat-primary" disabled={combatDisabled||!allRolled} onClick={()=>void combatChange('begin')}>Начать ходы</button>}
      {canEndTurn&&<button className="mdnd-combat-primary" disabled={combatDisabled||busy||!!combat.pending_attack} onClick={()=>void combatChange('next')}>{master?'Следующий ход':'Завершить ход'}</button>}
      {master&&<button className="vtt-danger" disabled={combatDisabled} onClick={()=>{if(window.confirm('Завершить бой и сбросить инициативу?'))void combatChange('end');}}>Завершить бой</button>}
    </>}
  </section></details>;
  const combatBanner=combat.phase==='active'&&<div className="mdnd-combat-banner" aria-live="polite">
    <strong>Раунд {combat.round_no} · {activeToken?.name??'Участник'}</strong>
  </div>;
  const panelUi=<details className="vtt-fold"><summary>{master?'Токены':'Выбор персонажа'}</summary><section className="mdnd-token-panel">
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
      <div><strong>{t.name}</strong><small>{t.cells}×{t.cells} · HP {t.hp}/{t.max_hp}</small><small>{t.kind==='creature'?teamNames[t.team]:t.claimed_by===userId&&userId?'Ваш персонаж':t.claimed_by?'Занят':'Свободен'}</small>{t.concentration&&<small>◆ {t.concentration.name}</small>}{t.concentration_check&&<small>{concentrationText(t)}</small>}</div>
      {t.concentration&&(master||t.claimed_by===userId)&&<button disabled={busy} onClick={()=>void endConcentration(t.id)}>Завершить концентрацию</button>}
      {master?<button disabled={busy} onClick={()=>openToken(t.id)}>{selected===t.id?'Выбран':'Настроить'}</button>:t.claimed_by===userId&&userId?<button disabled={busy} onClick={()=>void change('release',{p_token:t.id})}>Освободить</button>:<button disabled={busy||!!mine||!!t.claimed_by||!userId} onClick={()=>void change('claim',{p_token:t.id})}>{t.claimed_by?'Занят':'Выбрать'}</button>}
    </div>)}
  </section></details>;
  const tokenControls=master&&selectedToken&&<div className="mdnd-token-actions">
      <strong>{selectedToken.name}</strong>
      <label>Сторона<select value={selectedToken.team} disabled={busy} onChange={e=>void change('team',{p_token:selectedToken.id,p_team:e.target.value as Team})}>{Object.entries(teamNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>Текущие HP (макс. {selectedToken.max_hp})<input type="number" inputMode="numeric" value={hpInput} min={0} max={selectedToken.max_hp} onChange={e=>setHpInput(e.target.value)} disabled={busy}/></label>
      <button disabled={busy||hpInput.trim()===''||!Number.isInteger(Number(hpInput))||Number(hpInput)<0||Number(hpInput)>selectedToken.max_hp} onClick={()=>void change('hp',{p_token:selectedToken.id,p_hp:Number(hpInput)})}>Сохранить HP</button>
      {selectedToken.kind==='character'&&<button disabled={busy} onClick={()=>{if(window.confirm('Восстановить все ячейки заклинаний этого токена?'))void change('restore_slots',{p_token:selectedToken.id});}}>Восстановить ячейки</button>}
      {selectedToken.claimed_by&&<button disabled={busy} onClick={()=>void change('release',{p_token:selectedToken.id})}>Освободить персонажа</button>}
      <button className="vtt-danger" disabled={busy} onClick={()=>{if(window.confirm('Убрать '+selectedToken.name+' со стола? Карточка в коллекции останется.'))void change('remove',{p_token:selectedToken.id});}}>Удалить токен</button>
    </div>;
  return <>
    <style>{style}</style>
    {ready&&map&&origin&&<div ref={overlay} className="mdnd-tokens" aria-label="Токены на карте">
      <div className="mdnd-token-world" style={{transform:'translate('+(size.width/2+camera.x)+'px,'+(size.height/2+camera.y)+'px) scale('+camera.zoom+') rotate('+map.rotation+'deg)'}}>
        {aiming&&!areaDirectional&&activeToken&&chosenAttack&&<div className="mdnd-attack-range" aria-hidden="true" style={{
          left:origin.x+(activeToken.col-chosenAttack.cells)*origin.cell,top:origin.y+(activeToken.row-chosenAttack.cells)*origin.cell,
          width:(activeToken.cells+2*chosenAttack.cells)*origin.cell,height:(activeToken.cells+2*chosenAttack.cells)*origin.cell,...attackPaintCss(appearance.range),borderRadius:rangeShape==='circle'?'50%':0}}/>}
        {tokens.filter(t=>t.concentration?.area).map(t=><ZoneOverlay key={'conc-'+t.id} zone={t.concentration!.area!} origin={origin} kind="active" paint={appearance.area}/>)}
        {combat.pending_attack?.area&&<ZoneOverlay zone={combat.pending_attack.area} origin={origin} kind="active" paint={appearance.area}/>}
        {zone&&<ZoneOverlay zone={zone} origin={origin} kind="preview" paint={appearance.area}/>}
        {departing.map(t=><div key={'departing-'+t.id} className="mdnd-token-departing" aria-hidden="true" style={{left:origin.x+t.col*origin.cell,top:origin.y+t.row*origin.cell,width:origin.cell*t.cells,height:origin.cell*t.cells,'--team':teamColors[t.team]} as React.CSSProperties}><span className="mdnd-token-art" style={{fontSize:origin.cell*t.cells*.5}}>{portraits[t.id]?<img src={portraits[t.id]} alt="" draggable={false}/>:t.name.slice(0,1).toUpperCase()}</span></div>)}
        {tokens.map(t=>{
          const p=preview?.id===t.id?preview:t;
          const length=origin.cell*t.cells;
          return <button type="button" className="mdnd-token" key={t.id} data-down={t.hp===0?"yes":"no"} data-stable={t.stable?"yes":"no"} data-inspect="yes" data-control={control(t)?'yes':'no'} data-selected={selected===t.id?'yes':'no'} data-turn={combat.phase==='active'&&combat.active_token===t.id?'yes':'no'} data-target={targetable(t)?'yes':'no'} data-target-selected={(isArea?areaTargets.some(x=>x.id===t.id):isSpell?selectedSpellTargets.includes(t.id):selectedTarget?.id===t.id)?'yes':'no'}
            tabIndex={0} aria-label={t.name+', HP '+t.hp+' из '+t.max_hp}
            style={{left:origin.x+p.col*origin.cell,top:origin.y+p.row*origin.cell,width:length,height:length,'--team':teamColors[t.team],zIndex:preview?.id===t.id?2:1} as React.CSSProperties}
            onPointerDown={e=>{if(targetable(t)){e.preventDefault();e.stopPropagation();chooseTarget(t.id);setRightOpen(true);}else down(e,t);}} onPointerMove={move} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)} onContextMenu={e=>e.preventDefault()}
            onKeyDown={e=>{if(targetable(t)&&(e.key==='Enter'||e.key===' ')){e.preventDefault();chooseTarget(t.id);setRightOpen(true);return;}if(e.key==='Enter'||e.key===' '){e.preventDefault();openToken(t.id);return;}if(!control(t)||busyRef.current)return;const delta:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};const d=delta[e.key];if(d){e.preventDefault();void change('move',{p_token:t.id,p_col:cellIndex(t.col+d[0]),p_row:cellIndex(t.row+d[1]),p_revision:t.revision});}}}>
            <span className="mdnd-token-art" style={{fontSize:length*.5}}>{portraits[t.id]?<img src={portraits[t.id]} alt="" draggable={false}/>:t.name.slice(0,1).toUpperCase()}</span>
            {t.concentration&&<span className="mdnd-concentration-badge" title={t.concentration.name} style={{fontSize:clamp(length*.17,10,21)}}>К</span>}
            {!!Object.keys(t.effects??{}).length&&<span className="mdnd-effect-badges" title={CONDITIONS.filter(c=>hasCondition(t.effects,c.key)).map(c=>c.name).join(', ')} style={{fontSize:clamp(length*.15,9,15)}}>{CONDITIONS.filter(c=>hasCondition(t.effects,c.key)).slice(0,3).map(c=><i key={c.key}>{c.badge}</i>)}{Object.keys(t.effects??{}).length>3&&<i>+{Object.keys(t.effects??{}).length-3}</i>}</span>}
            <span className="mdnd-token-name" style={{fontSize:clamp(length*.17,9,26)}}>{t.name}</span>
            {t.hp===0&&(t.kind==='character'||exhausted6(t.effects))&&<span className="mdnd-token-life" style={{fontSize:clamp(length*.16,9,20)}}>{exhausted6(t.effects)?'ИСТ 6':t.stable?'Стабилен':'✓'.repeat(t.death_successes??0)+' · '+'×'.repeat(t.death_failures??0)}</span>}
            <span className="mdnd-token-hp" style={{fontSize:clamp(length*.15,8,23)}}><i style={{width:(100*t.hp/t.max_hp)+'%'}}/><span>{t.hp}/{t.max_hp}</span></span>
            {preview?.id===t.id&&combat.phase==='active'&&<span className="mdnd-token-distance" style={{fontSize:clamp(length*.15,8,23)}}>Осталось {shownMovement.remaining} фт</span>}
          </button>;
        })}
      </div>
      {areaPicking&&aiming&&isArea&&<div className="mdnd-area-picker" aria-label="Выбор области заклинания" onPointerDown={e=>{e.preventDefault();e.stopPropagation();placeArea(e);setAreaPicking(false);setRightOpen(true);}} onPointerMove={e=>{if(e.pointerType==='mouse')placeArea(e);}}/>}
    </div>}
    {concentrationNotice.length>0&&<div className="mdnd-concentration-notice" role="status">{concentrationNotice.map((v,i)=><span key={i}>{v}</span>)}</div>}
    {!panel&&(error||readError)&&<div className="mdnd-token-notice" role="alert">{error||readError}</div>}
    {combat.phase==='active'&&<div className="mdnd-combat-hud">
      {combatBanner}
    </div>}
    {!panel&&combatError&&<div className="mdnd-combat-notice" role="alert">{combatError}</div>}
    <button type="button" className="vtt-edge vtt-edge-right" aria-expanded={rightOpen} aria-controls="vtt-character-drawer" aria-label={rightOpen?'Закрыть лист токена':'Открыть лист токена'} title={rightOpen?'Закрыть лист':'Лист персонажа или существа'} onClick={()=>{
      if(rightOpen){setRightOpen(false);return;}
      const preferred=mine??(master?(activeToken??tokens.find(t=>t.kind==='character')??tokens[0]):undefined);
      if(!selectedToken&&preferred)openToken(preferred.id);else setRightOpen(true);
    }}><span aria-hidden="true" className="vtt-edge-chevron"/></button>
    <aside id="vtt-character-drawer" className="vtt-drawer vtt-right-drawer" aria-label="Лист токена" hidden={!rightOpen}>
      <div className="vtt-drawer-heading vtt-right-head"><div><small>{selectedToken?.kind==='creature'?'Бестиарий':'Лист персонажа'}</small><h2>{selectedToken?.name??'Выбор токена'}</h2></div></div>
      <div className="vtt-drawer-scroll">
        {tokens.length>0&&<label className="vtt-token-picker"><span>Токен</span><select value={selectedToken?.id??''} onChange={e=>{if(e.target.value)openToken(e.target.value);}}><option value="" disabled>Выберите токен</option>{tokens.map(t=><option key={t.id} value={t.id}>{t.name} · {t.kind==='character'?'персонаж':'существо'}</option>)}</select></label>}
        {!selectedToken&&<small>{tokens.length?'Выберите токен в списке или на карте.':'На столе пока нет токенов.'}</small>}
      {mayAct&&activeToken&&selectedToken?.id!==activeToken.id&&<button onClick={()=>openToken(activeToken.id)}>Текущий ход: {activeToken.name}</button>}
      {selectedToken&&<>
        {combat.phase==='initiative'&&combat.participants.includes(selectedToken.id)&&(master||selectedToken.claimed_by===userId&&!!userId)&&<details className="vtt-fold" open><summary>Инициатива</summary><section>{combat.initiatives[selectedToken.id]?<small>Инициатива: {combat.initiatives[selectedToken.id].total}</small>:<button disabled={combatDisabled} onClick={()=>void combatChange('roll',selectedToken.id)}>Бросить инициативу · d20</button>}{master&&allRolled&&<button disabled={combatDisabled} onClick={()=>void combatChange('begin')}>Начать ходы</button>}</section></details>}
        {selectedToken.id===activeToken?.id&&mayAct&&<details className="vtt-fold" open><summary>Действие и бонусное действие</summary><section>{sheetDirty&&<small>Сохраните изменения листа перед действием.</small>}{actionUi}{combatError&&<small role="alert">{combatError}</small>}</section></details>}
        <details className="vtt-fold"><summary>Состояния и эффекты {Object.keys(selectedToken.effects??{}).length?' ('+Object.keys(selectedToken.effects??{}).length+')':''}</summary><section className="mdnd-effects-panel">
          <small>Скорость: {effectiveSpeed(selectedToken.effects,selectedToken.speed)} фт{hasCondition(selectedToken.effects,'prone')?' · ползание ×2':''}</small>
          {!Object.keys(selectedToken.effects??{}).length&&<small>Нет активных состояний.</small>}
          {CONDITIONS.flatMap(c=>conditionInstances(selectedToken.effects,c.key).map((effect,i)=><div className="mdnd-effect-row" key={c.key+':'+(effect.id??i)}><div><strong>{c.name}{c.key==='exhaustion'?' · уровень '+effect.level:''}</strong><small>{effect.rounds===null?'До снятия':effect.rounds+' раунд(ов)'}{effect.link?' · концентрация':''}{effect.source?' · '+(tokens.find(t=>t.id===effect.source)?.name??'Источник отсутствует'):''}{effect.reach!=null?' · '+effect.reach+' фт':''}{effect.automatic?' · автоматически':''}</small></div>{master&&<button type="button" disabled={busy||combatBusy||!canOperate} onClick={()=>void changeEffect(selectedToken,'remove',c.key,effect.id)}>Снять</button>}</div>))}
          {hasCondition(selectedToken.effects,'prone')&&(master||selectedToken.claimed_by===userId&&!!userId)&&<button disabled={busy||combatBusy||!canOperate||selectedToken.hp<=0||effectiveSpeed(selectedToken.effects,selectedToken.speed)<5||combat.phase==='initiative'||(combat.phase==='active'&&combat.active_token!==selectedToken.id)} onClick={()=>void changeEffect(selectedToken,'stand','prone')}>Встать{combat.phase==='active'?' · половина скорости':''}</button>}
          {master&&<>
            <label>Состояние<select value={effectCode} onChange={e=>{setEffectCode(e.target.value as ConditionCode);setEffectSource('');}}>{CONDITIONS.map(c=><option key={c.key} value={c.key}>{c.name}</option>)}</select></label>
            {effectCode==='exhaustion'?<label>Уровень истощения<select value={effectLevel} onChange={e=>setEffectLevel(Number(e.target.value))}>{[1,2,3,4,5,6].map(n=><option key={n} value={n}>{n}</option>)}</select><small>4: половина максимума HP. 5: скорость 0. 6: токен остаётся на столе без действий и спасбросков.</small></label>:<label>Источник{sourceRequired?' (обязательно)':''}<select value={effectSource} onChange={e=>setEffectSource(e.target.value)}><option value="">Без источника</option>{tokens.filter(t=>t.id!==selectedToken.id).map(t=><option value={t.id} key={t.id}>{t.name} · {t.col},{t.row}</option>)}</select></label>}
            {effectCode==='grappled'&&<label>Дальность захвата (фт)<input type="number" min={0} max={120} step={5} value={effectReach} onChange={e=>setEffectReach(e.target.value)}/></label>}
            {!permanentEffect&&<><label className="vtt-check"><input type="checkbox" checked={effectIndefinite} onChange={e=>setEffectIndefinite(e.target.checked)}/>До ручного снятия</label>
            {!effectIndefinite&&<label>Длительность (раунды)<input type="number" inputMode="numeric" value={effectRounds} min={1} max={1000} onChange={e=>setEffectRounds(e.target.value)}/></label>}</>}
            <button disabled={busy||combatBusy||!canOperate||(sourceRequired&&(!effectSource||effectSource===selectedToken.id))||(!permanentEffect&&!effectIndefinite&&(!effectRounds.trim()||!Number.isInteger(Number(effectRounds))||Number(effectRounds)<1||Number(effectRounds)>1000))} onClick={()=>void changeEffect(selectedToken,'add',effectCode)}>Добавить / обновить состояние</button>
            <small>Каждый источник имеет свой срок. Счётчик уменьшается после хода токена. Захват снимается при утрате досягаемости или недееспособности источника.</small>
          </>}
          {effectMessage&&<small role="status">{effectMessage}</small>}
        </section></details>
        {tokenControls&&<details className="vtt-fold"><summary>Управление токеном</summary><section>{tokenControls}</section></details>}
        <TokenSheet key={selectedToken.id} sessionId={sessionId} token={selectedToken} allowed={master||!!userId&&selectedToken.kind==='character'&&selectedToken.claimed_by===userId} disabled={!canOperate||busy||combatBusy} onDirty={setDirty} onSaved={()=>void refresh()}/>
      </>}
      </div>
    </aside>
    {areaPicking&&<button className="vtt-area-cancel" onClick={()=>{setAreaPicking(false);setRightOpen(true);}}>Отменить выбор области</button>}
    {panel&&createPortal(<>{combatPanel}{panelUi}</>,panel)}
  </>;
}


