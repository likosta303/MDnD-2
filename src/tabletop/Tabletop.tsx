import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { supabase, errorMessage } from '../services/supabase';
import { anchoredZoom, BASE_CELL, BUCKET, fitCamera, initialCamera, MAX_BYTES, MAX_DIMENSION, MAX_PIXELS } from './tableModel';
import type { Camera, GridConfig, MapConfig, Point, TableSnapshot } from './tableModel';
import './tabletop.css';
import Tokens, { attackPaintCss, defaultAttackAppearance, readAttackAppearance, saveAttackAppearance } from './Tokens';
import type { AttackAppearance, AttackOutlineStyle, AttackPaint } from './Tokens';
import Dice from './Dice';

type Props = {
  sessionId: string; sessionName: string; role: 'master' | 'player';
  snapshot: TableSnapshot | null; tableStatus: string; leaving: boolean;
  onLeave: () => Promise<void>; onHome: () => Promise<void>; onSnapshot: (snapshot: TableSnapshot) => void;
};
type Draft = { revision: number; map: MapConfig; grid: GridConfig };
const formats: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x+b.x)/2, y: (a.y+b.y)/2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x-b.x, a.y-b.y);

function Range({ label, value, min, max, unit = '%', disabled, onChange }: { label: string; value: number; min: number; max: number; unit?: string; disabled: boolean; onChange: (v: number) => void }) {
  return <label className="vtt-range"><span>{label}<output>{value}{unit}</output></span>
    <input type="range" min={min} max={max} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))} /></label>;
}

function AttackPaintFields({title,shape,value,onChange}:{title:string;shape:'square'|'circle';value:AttackPaint;onChange:(patch:Partial<AttackPaint>)=>void}){
  const colorStyle:React.CSSProperties={width:50,height:38,padding:3,border:'1px solid #625765',borderRadius:7,background:'#302936',cursor:'pointer',flexShrink:0};
  const disabled=value.outlineStyle==='none';
  return <div style={{display:'grid',gap:8,padding:'10px 0',borderBottom:'1px solid #403844'}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8}}><strong>{title}</strong>
      <div aria-hidden="true" style={{width:60,height:38,flex:'none',borderRadius:6,background:'#eeeae3',display:'grid',placeItems:'center'}}>
        <div style={{width:32,height:32,borderRadius:shape==='circle'?'50%':0,...attackPaintCss(value)}}/>
      </div>
    </div>
    <label className="vtt-color"><span>Цвет заливки</span><input type="color" value={value.fill} style={colorStyle} onChange={e=>onChange({fill:e.target.value})}/></label>
    <Range label="Непрозрачность заливки" value={value.fillOpacity} min={0} max={100} disabled={false} onChange={fillOpacity=>onChange({fillOpacity})}/>
    <label className="vtt-color"><span>Обводка</span><select aria-label={title+' · стиль обводки'} value={value.outlineStyle} style={{minWidth:0,maxWidth:'66%'}} onChange={e=>onChange({outlineStyle:e.target.value as AttackOutlineStyle})}>
      <option value="solid">Сплошная</option><option value="dashed">Пунктир</option><option value="dotted">Точки</option><option value="none">Без обводки</option>
    </select></label>
    {!disabled&&<>
      <label className="vtt-color"><span>Цвет обводки</span><input type="color" value={value.outline} style={colorStyle} onChange={e=>onChange({outline:e.target.value})}/></label>
      <Range label="Толщина обводки" value={value.outlineWidth} min={1} max={6} unit=" px" disabled={false} onChange={outlineWidth=>onChange({outlineWidth})}/>
      <Range label="Непрозрачность обводки" value={value.outlineOpacity} min={0} max={100} disabled={false} onChange={outlineOpacity=>onChange({outlineOpacity})}/>
    </>}
  </div>;
}

export default function Tabletop({ sessionId, sessionName, role, snapshot, tableStatus, leaving, onLeave, onHome, onSnapshot }: Props) {
  const master = role === 'master';
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const sizeRef = useRef({ width: 0, height: 0 });
  const cameraRef = useRef<Camera>(initialCamera);
  const [camera, setCamera] = useState<Camera>(initialCamera);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [drawer, setDrawer] = useState(false);
  const [attackAppearance,setAttackAppearance]=useState<AttackAppearance>(readAttackAppearance);
  useEffect(()=>saveAttackAppearance(attackAppearance),[attackAppearance]);
  const changeAppearance=(key:keyof AttackAppearance,patch:Partial<AttackPaint>)=>setAttackAppearance(old=>({...old,[key]:{...old[key],...patch}}));
  const sheetDirtyRef=useRef(false);
  const onSheetDirty=useCallback((v:boolean)=>{sheetDirtyRef.current=v;},[]);
  const narrowRightOpen=useCallback(()=>{if(window.innerWidth<900)setDrawer(false);},[]);
  const confirmExit=()=>!(draft||sheetDirtyRef.current)||window.confirm("Выйти без сохранения настроек или листа?");
  const [tokenPanel, setTokenPanel] = useState<HTMLDivElement | null>(null);
  const [dicePanel, setDicePanel] = useState<HTMLDivElement | null>(null);
  const [image, setImage] = useState<{ path: string; element: HTMLImageElement } | null>(null);
  const [imageError, setImageError] = useState('');
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const busyRef = useRef(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const fitPath = useRef<string | null>(null);
  const mapPath = snapshot?.map?.path;
  const editing = master && draft !== null && draft.revision === snapshot?.revision;
  const conflict = draft !== null && !editing;
  const map = editing ? draft.map : snapshot?.map ?? null;
  const grid = editing ? draft.grid : snapshot?.grid;
  const locked = !!busy || leaving || !snapshot;
  const updateCamera = useCallback((next: Camera) => {
    cameraRef.current = next;
    setCamera(next);
  }, []);

  useEffect(() => {
    const oldOverflow = document.body.style.overflow;
    const main = document.querySelector('main');
    const oldInert = main?.inert;
    document.body.style.overflow = 'hidden';
    if (main) main.inert = true;
    const syncFull = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', syncFull);
    return () => {
      document.body.style.overflow = oldOverflow;
      if (main) main.inert = oldInert ?? false;
      document.removeEventListener('fullscreenchange', syncFull);
      if (document.fullscreenElement === root.current) void document.exitFullscreen?.().catch(() => {});
    };
  }, []);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const observe = () => {
      const rect = el.getBoundingClientRect();
      const next = { width: rect.width, height: rect.height };
      if (next.width === sizeRef.current.width && next.height === sizeRef.current.height) return;
      sizeRef.current = next;
      setSize(next);
    };
    const ro = new ResizeObserver(observe);
    ro.observe(el);
    observe();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setImage(null);
    setImageError('');
    if (!mapPath) { fitPath.current = null; return; }
    let cancelled = false;
    let url: string | undefined;
    (async () => {
      try {
        const { data, error } = await supabase.storage.from(BUCKET).download(mapPath);
        if (error) throw error;
        if (cancelled) return;
        if (!data) throw new Error('Пустой файл карты.');
        url = URL.createObjectURL(data);
        const element = new Image();
        element.src = url;
        await element.decode();
        if (!cancelled) setImage({ path: mapPath, element });
      } catch (error) {
        if (!cancelled) setImageError(errorMessage(error));
      }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [mapPath, reload]);

  useEffect(() => {
    if (map && image?.path === map.path && size.width && size.height && fitPath.current !== map.path) {
      fitPath.current = map.path;
      updateCamera(fitCamera(size.width, size.height, map));
    }
  }, [map, image, size, updateCamera]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !size.width || !size.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(size.width * dpr), h = Math.round(size.height * dpr);
    if (el.width !== w) el.width = w;
    if (el.height !== h) el.height = h;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#141419';
    ctx.fillRect(0, 0, size.width, size.height);
    if (!map || image?.path !== map.path) return;
    ctx.save();
    ctx.translate(size.width/2 + camera.x, size.height/2 + camera.y);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.rotate(map.rotation * Math.PI/180);
    const mw = map.width * map.scale/100, mh = map.height * map.scale/100;
    const x = -mw/2, y = -mh/2;
    ctx.drawImage(image.element, x, y, mw, mh);
    if (grid?.enabled) {
      const cell = BASE_CELL * grid.scale/100;
      const stride = Math.max(1, Math.ceil(4/(cell*camera.zoom)));
      const step = cell * stride;
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, mw, mh); ctx.clip();
      ctx.beginPath();
      for (let gx = x + cell*grid.offsetX/100; gx <= x+mw; gx += step) { ctx.moveTo(gx, y); ctx.lineTo(gx, y+mh); }
      for (let gy = y + cell*grid.offsetY/100; gy <= y+mh; gy += step) { ctx.moveTo(x, gy); ctx.lineTo(x+mw, gy); }
      ctx.strokeStyle = grid.color === 'white' ? '#ffffff' : '#000000';
      ctx.globalAlpha = grid.opacity/100;
      ctx.lineWidth = 1.3/camera.zoom;
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }, [camera, size, map, grid, image]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    function wheel(e: WheelEvent) {
      if (e.target !== el && !(e.target instanceof Element && e.target.closest('.mdnd-token'))) return;
      e.preventDefault();
      const rect = el!.getBoundingClientRect();
      const p = { x: e.clientX-rect.left, y: e.clientY-rect.top };
      const current = cameraRef.current;
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1);
      updateCamera(anchoredZoom(current, p, p, current.zoom * Math.exp(-delta*.0015), rect.width, rect.height));
    }
    const host = root.current;
    host?.addEventListener('wheel', wheel, { passive: false });
    return () => host?.removeEventListener('wheel', wheel);
  }, [updateCamera]);

  function localPoint(e: ReactPointerEvent<HTMLCanvasElement>): Point {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX-rect.left, y: e.clientY-rect.top };
  }
  function pointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    if (pointers.current.size >= 2) return;
    e.preventDefault();
    pointers.current.set(e.pointerId, localPoint(e));
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function pointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.has(e.pointerId)) return;
    const before = [...pointers.current.values()];
    pointers.current.set(e.pointerId, localPoint(e));
    const after = [...pointers.current.values()];
    const current = cameraRef.current;
    if (before.length === 1) {
      updateCamera({ ...current, x: current.x + after[0].x-before[0].x, y: current.y + after[0].y-before[0].y });
    } else {
      const scale = distance(after[0], after[1]) / Math.max(1, distance(before[0], before[1]));
      const s = sizeRef.current;
      updateCamera(anchoredZoom(current, midpoint(before[0], before[1]), midpoint(after[0], after[1]), current.zoom * scale, s.width, s.height));
    }
  }
  function pointerUp(e: ReactPointerEvent<HTMLCanvasElement>) { pointers.current.delete(e.pointerId); }
  function zoom(factor: number) {
    const s = sizeRef.current;
    const p = { x: s.width/2, y: s.height/2 };
    const current = cameraRef.current;
    updateCamera(anchoredZoom(current, p, p, current.zoom * factor, s.width, s.height));
  }
  const fit = () => updateCamera(fitCamera(size.width, size.height, map));

  function changeMap(patch: Partial<MapConfig>) {
    if (!snapshot?.map || !master || locked || conflict) return;
    setDraft(old => ({ revision: snapshot.revision, map: { ...(old?.map ?? snapshot.map!), ...patch }, grid: old?.grid ?? snapshot.grid }));
  }
  function changeGrid(patch: Partial<GridConfig>) {
    if (!snapshot?.map || !master || locked || conflict) return;
    setDraft(old => ({ revision: snapshot.revision, map: old?.map ?? snapshot.map!, grid: { ...(old?.grid ?? snapshot.grid), ...patch } }));
  }
  async function publish(base: TableSnapshot, nextMap: MapConfig | null, nextGrid: GridConfig) {
    const { data, error } = await supabase.rpc('vtt2_set_map', { p_session: sessionId, p_revision: base.revision, p_map: nextMap, p_grid: nextGrid });
    if (error) throw error;
    const revision = Number(data);
    if (!Number.isSafeInteger(revision) || revision <= base.revision) throw new Error('Сервер не подтвердил версию карты.');
    onSnapshot({ sessionId, map: nextMap, grid: nextGrid, revision });
    setDraft(null);
  }
  async function cleanup(path: string) {
    try {
      const { error } = await supabase.storage.from(BUCKET).remove([path]);
      if (error) throw error;
    } catch { setMessage('Карта сохранена, но прежний файл не удалось удалить из хранилища.'); }
  }
  async function run(label: string, operation: () => Promise<void>) {
    if (busyRef.current || !master || !snapshot || leaving) return;
    busyRef.current = true;
    setBusy(label); setMessage('');
    try { await operation(); } catch (error) { setMessage(errorMessage(error)); }
    finally { busyRef.current = false; setBusy(''); }
  }
  async function upload(file: File) {
    const base = snapshot;
    if (!base || draft || !master) return;
    await run('Загрузка карты…', async () => {
      const ext = formats[file.type];
      if (!ext) throw new Error('Выберите PNG, JPG или WebP.');
      if (file.size > MAX_BYTES) throw new Error('Размер файла не должен превышать 20 МБ.');
      const url = URL.createObjectURL(file);
      let width = 0, height = 0;
      try {
        const img = new Image(); img.src = url; await img.decode();
        width = img.naturalWidth; height = img.naturalHeight;
      } finally { URL.revokeObjectURL(url); }
      if (!width || !height || width > MAX_DIMENSION || height > MAX_DIMENSION || width*height > MAX_PIXELS) {
        throw new Error('Максимум 8192 пикселя по стороне и 40 мегапикселей всего.');
      }
      const path = sessionId + '/' + crypto.randomUUID() + '.' + ext;
      const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      // If the response to publish is lost, do not delete an image that may already be shared.
      await publish(base, { path, width, height, scale: 100, rotation: 0 }, base.grid);
      if (base.map) await cleanup(base.map.path);
    });
  }
  function removeMap() {
    const base = snapshot;
    if (!base?.map || draft || !window.confirm('Убрать карту со стола для всех участников?')) return;
    void run('Удаление карты…', async () => {
      await publish(base, null, base.grid);
      await cleanup(base.map!.path);
    });
  }
  function apply() {
    if (!draft || !snapshot || conflict) return;
    void run('Сохранение настроек…', () => publish(snapshot, draft.map, draft.grid));
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement === root.current) await document.exitFullscreen();
      else if (root.current?.requestFullscreen) await root.current.requestFullscreen();
      else setMessage('Браузер не поддерживает скрытие системных панелей. Стол уже занимает всю страницу.');
    } catch { setMessage('Браузер не разрешил скрыть системные панели. Стол уже во весь экран страницы.'); }
  }

  return createPortal(
    <div className="vtt-table" ref={root}>
      <canvas className="vtt-canvas" ref={canvas} aria-label="Игровая карта. Перетаскивание для перемещения камеры, колесо или два пальца для масштабирования." onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp} onLostPointerCapture={pointerUp} onContextMenu={e => e.preventDefault()} />
      <Tokens sessionId={sessionId} master={master} map={map} grid={grid} camera={camera} size={size}
        appearance={attackAppearance} panel={tokenPanel} leftOpen={drawer} onRightOpen={narrowRightOpen} onSheetDirty={onSheetDirty} disabled={locked || !!draft} ready={!!map && image?.path === map.path} />
      <Dice sessionId={sessionId} panel={dicePanel} onOpenDrawer={()=>setDrawer(true)} leaving={leaving} />
      <div className="vtt-top">
        <div className="vtt-title"><strong>{sessionName}</strong><small>{master ? 'Мастер' : 'Игрок'} · {tableStatus}</small></div>
        <button type="button" className="vtt-icon" aria-label={fullscreen ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим'} onClick={() => void toggleFullscreen()}>{fullscreen ? '⤢' : '⛶'}</button>
        <button type="button" className="vtt-home" disabled={!!busy || leaving} onClick={() => {
          if (confirmExit()) void onHome();
        }}>На главную</button>
      </div>
      {(busy || message) && <div className="vtt-notice" role={message ? 'alert' : 'status'}>{busy || message}{!busy && <button type="button" aria-label="Закрыть сообщение" onClick={() => setMessage('')}>✕</button>}</div>}
      {!map && <div className="vtt-empty">
        <span className="vtt-diamond" aria-hidden="true">◇</span>
        <strong>{snapshot ? (master ? 'Карта не загружена' : 'Ожидаем карту от мастера') : 'Подключаем игровой стол…'}</strong>
        {!snapshot && <small>{tableStatus}</small>}
        {snapshot && master && <button disabled={locked} onClick={() => fileInput.current?.click()}>Загрузить карту</button>}
      </div>}
      {map && image?.path !== map.path && <div className="vtt-empty"><strong>{imageError ? 'Не удалось загрузить карту' : 'Загрузка карты…'}</strong>{imageError && <><small>{imageError}</small><button onClick={() => setReload(v => v+1)}>Повторить</button></>}</div>}
      <div className="vtt-bottom">
        <button type="button" aria-label="Уменьшить" onClick={() => zoom(1/1.25)}>−</button>
        <output aria-label="Масштаб камеры">{Math.round(camera.zoom*100)}%</output>
        <button type="button" aria-label="Увеличить" onClick={() => zoom(1.25)}>+</button>
        <button type="button" onClick={fit} disabled={!map}>Вся карта</button>
      </div>
      {master && <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void upload(file); }} />}
      <button type="button" className="vtt-edge vtt-edge-left" aria-label={drawer?'Закрыть настройки и журнал':'Открыть настройки и журнал'} title={drawer?'Закрыть настройки':'Настройки и журнал'} aria-expanded={drawer} aria-controls="vtt-settings-drawer" onClick={()=>setDrawer(v=>!v)}><span aria-hidden="true" className="vtt-edge-chevron"/></button>
      {drawer && <aside id="vtt-settings-drawer" className="vtt-drawer vtt-left-drawer" aria-label="Настройки и журнал">
        <div className="vtt-drawer-heading"><h2>Настройки и журнал</h2></div>
        <div className="vtt-drawer-scroll">
        <div ref={setDicePanel} />
        <details className="vtt-fold"><summary>Отображение атак</summary><section>
          <AttackPaintFields title="Дальность атаки" shape="square" value={attackAppearance.range} onChange={patch=>changeAppearance('range',patch)}/>
          <AttackPaintFields title="Область действия" shape="circle" value={attackAppearance.area} onChange={patch=>changeAppearance('area',patch)}/>
          <button type="button" onClick={()=>setAttackAppearance(defaultAttackAppearance())}>Вернуть стандартное оформление</button>
          <small>Настройки сохраняются в этом браузере.</small>
        </section></details>
        <div ref={setTokenPanel} />
        {master && <>
          <details className="vtt-fold"><summary>Карта</summary><section>
            <button disabled={locked || !!draft} onClick={() => fileInput.current?.click()}>{map ? 'Заменить карту' : 'Загрузить карту'}</button>
            {map && <>
              <small>{map.width} × {map.height} px</small>
              <Range label="Размер карты" value={map.scale} min={10} max={400} disabled={locked || conflict} onChange={scale => changeMap({ scale })} />
              <Range label="Поворот" value={map.rotation} min={0} max={359} unit="°" disabled={locked || conflict} onChange={rotation => changeMap({ rotation })} />
              <button className="vtt-danger" disabled={locked || !!draft} onClick={removeMap}>Убрать карту</button>
            </>}
          </section></details>
          {map && grid && <details className="vtt-fold"><summary>Сетка</summary><section>
            <label className="vtt-check"><input type="checkbox" checked={grid.enabled} disabled={locked || conflict} onChange={e => changeGrid({ enabled: e.target.checked })} />Показывать сетку</label>
            <Range label="Размер клетки" value={grid.scale} min={10} max={400} disabled={locked || conflict} onChange={scale => changeGrid({ scale })} />
            <Range label="Сдвиг по X" value={grid.offsetX} min={0} max={99} disabled={locked || conflict} onChange={offsetX => changeGrid({ offsetX })} />
            <Range label="Сдвиг по Y" value={grid.offsetY} min={0} max={99} disabled={locked || conflict} onChange={offsetY => changeGrid({ offsetY })} />
            <label className="vtt-color">Цвет<select value={grid.color} disabled={locked || conflict} onChange={e => changeGrid({ color: e.target.value === 'white' ? 'white' : 'black' })}><option value="black">Чёрный</option><option value="white">Белый</option></select></label>
            <Range label="Видимость линий" value={grid.opacity} min={10} max={100} disabled={locked || conflict} onChange={opacity => changeGrid({ opacity })} />
            <small>1 клетка = 5 футов</small>
          </section></details>}
          {draft && <section className="vtt-save">{conflict && <small role="alert">Карта изменилась на сервере. Отмените старые настройки.</small>}
            <button disabled={locked || conflict} onClick={apply}>Применить для всех</button>
            <button disabled={!!busy} onClick={() => setDraft(null)}>Отменить настройки</button>
          </section>}
        </>}
        <details className="vtt-fold"><summary>Камера</summary><section><small>Перетащите карту. Для приближения используйте колесо мыши или два пальца.</small><button disabled={!map} onClick={fit}>Показать всю карту</button></section></details>
        <section><button className="vtt-danger" disabled={!!busy || leaving} onClick={() => {
          if (confirmExit()) void onLeave();
        }}>{leaving ? 'Выходим…' : 'Выйти из сессии'}</button></section>
        </div>
      </aside>}
    </div>, document.body
  );
}



