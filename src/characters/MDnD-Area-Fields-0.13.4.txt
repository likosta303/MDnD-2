import type {AreaSettings,AreaShape,RangeShape} from './characterRules';
export function AreaFields({value,change}:{value:AreaSettings & {resolution?:string};change:(patch:Partial<AreaSettings>)=>void}){
 const shape=value.areaShape==='rectangle'?'none':value.areaShape??'none';
 const fixed=value.resolution==='melee'||value.resolution==='ranged';
 const rangeShape:RangeShape=value.resolution==='ranged'?'circle':value.resolution==='melee'?'square':value.rangeShape??'square';
 return <div className="ch-fields two"><label className="ch-field"><span>Тип дальности атаки</span><select value={rangeShape} disabled={fixed} onChange={e=>change({rangeShape:e.target.value as RangeShape})}><option value="square">Ближняя атака · квадрат</option><option value="circle">Дальняя атака · круг</option></select></label><label className="ch-field"><span>Область действия</span><select value={shape} onChange={e=>change({areaShape:e.target.value as AreaShape})}>
 <option value="none">Одна / отдельные цели</option><option value="sphere">Сфера / круг</option><option value="cube">Квадрат</option><option value="cone">Конус</option><option value="line">Линия</option></select></label>
 {shape!=='none'&&<label className="ch-field"><span>{shape==='sphere'?'Радиус':shape==='cube'?'Сторона':'Длина'} (фт)</span><AreaNumber value={value.areaFeet??15} max={120} change={areaFeet=>change({areaFeet})}/></label>}
 {(shape==='line')&&<label className="ch-field"><span>Ширина (фт)</span><AreaNumber value={value.areaWidthFeet??5} max={30} change={areaWidthFeet=>change({areaWidthFeet})}/></label>}</div>;
}
import {useState,useEffect} from 'react';
function AreaNumber({value,max,change}:{value:number;max:number;change:(value:number)=>void}){
 const [draft,setDraft]=useState(String(value));const [focus,setFocus]=useState(false);
 useEffect(()=>{if(!focus)setDraft(String(value));},[value,focus]);
 return <input type="number" inputMode="numeric" min={5} max={max} value={focus?draft:value} onFocus={()=>{setDraft(String(value));setFocus(true);}} onChange={e=>{setDraft(e.target.value);if(e.target.value!==''&&Number.isFinite(Number(e.target.value)))change(Math.max(5,Math.min(max,Math.trunc(Number(e.target.value)))));}} onBlur={()=>setFocus(false)}/>;
}
