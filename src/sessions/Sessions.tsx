import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { supabase, errorMessage } from '../services/supabase';
import { readSnapshot } from '../tabletop/tableModel';
import type { TableSnapshot } from '../tabletop/tableModel';
const Tabletop = lazy(() => import('../tabletop/Tabletop'));

type Role = 'master' | 'player';
type GameSession = {
  id: string;
  name: string;
  description: string;
  owner_id: string;
  has_master: boolean;
  players: number;
};
type Membership = { session_id: string; role: Role; seen_at: string };
type ActiveSession = { session: GameSession; role: Role };

const LIST_REFRESH = 5000;
const HEARTBEAT = 20000;

export function Sessions({ userId }: { userId: string }) {
  const [sessions, setSessions] = useState<GameSession[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const busyRef = useRef(false);
  const alive = useRef(true);
  const activeRef = useRef<ActiveSession | null>(null);
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<GameSession | null>(null);
  const [active, setActive] = useState<ActiveSession | null>(null);
  const [tableStatus, setTableStatus] = useState('Подключение к столу…');
  const [snapshot, setSnapshot] = useState<TableSnapshot | null>(null);
  const acceptSnapshot = useCallback((next: TableSnapshot) => {
    if (activeRef.current?.session.id !== next.sessionId) return;
    setSnapshot(old => old?.sessionId === next.sessionId && old.revision >= next.revision ? old : next);
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      const current = activeRef.current;
      activeRef.current = null;
      if (current) void Promise.resolve(supabase.rpc('vtt2_leave', {
        p_session: current.session.id,
      })).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (active) return;
    let stopped = false;
    let inFlight: Promise<void> | null = null;
    function refresh(): Promise<void> {
      if (inFlight) return inFlight;
      inFlight = (async () => {
        try {
          const [list, own] = await Promise.all([
            supabase.rpc('vtt2_list'),
            supabase.from('vtt_session_members').select('session_id,role,seen_at').eq('user_id', userId),
          ]);
          if (list.error) throw list.error;
          if (own.error) throw own.error;
          if (stopped) return;
          setSessions((list.data ?? []) as GameSession[]);
          setMemberships((own.data ?? []) as Membership[]);
          setListError('');
        } catch (error) {
          if (!stopped) setListError(errorMessage(error));
        } finally {
          if (!stopped) setLoading(false);
        }
      })().finally(() => { inFlight = null; });
      return inFlight;
    }
    refreshRef.current = refresh;
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, LIST_REFRESH);
    const resume = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [active, userId]);

  useEffect(() => {
    if (!active) return;
    const id = active.session.id;
    let stopped = false;
    let heartbeating = false;
    let reading = false;
    let validMembership = true;

    function loseMembership() {
      if (stopped) return;
      activeRef.current = null;
      setSnapshot(null);
      setActive(null);
      setNotice('Подключение к сессии завершено. Возможно, истекло время активности или сессия была удалена. Войдите снова.');
    }

    async function heartbeat() {
      if (stopped || heartbeating) return;
      heartbeating = true;
      try {
        const { data, error } = await supabase.rpc('vtt2_heartbeat', { p_session: id });
        if (error) throw error;
        if (stopped) return;
        if (data !== true) {
          validMembership = false;
          loseMembership();
          return;
        }
        validMembership = true;
      } catch (error) {
        if (!stopped) {
          validMembership = false;
          setTableStatus('Связь с сессией потеряна: ' + errorMessage(error));
        }
      } finally { heartbeating = false; }
    }

    async function readTable() {
      if (stopped || reading) return;
      reading = true;
      try {
        const { data, error } = await supabase.from('vtt_table_states')
          .select('session_id,state,map_revision,updated_at').eq('session_id', id).maybeSingle();
        if (error) throw error;
        if (stopped) return;
        if (!data) {
          setTableStatus('Состояние стола недоступно. Проверяем соединение…');
          void heartbeat();
        } else {
          acceptSnapshot(readSnapshot(id, data.state, data.map_revision));
          if (validMembership) setTableStatus('Общий стол подключён');
        }
      } catch (error) {
        if (!stopped) setTableStatus('Ошибка загрузки стола: ' + errorMessage(error));
      } finally { reading = false; }
    }
    void heartbeat();
    void readTable();
    const pulse = window.setInterval(() => { void heartbeat(); }, HEARTBEAT);
    const channel = supabase.channel('table-map-' + id + '-' + crypto.randomUUID())
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'vtt_table_states', filter: 'session_id=eq.' + id }, () => { void readTable(); })
      .subscribe();
    const poll = window.setInterval(() => { void readTable(); }, 3000);
    const resume = () => { if (!document.hidden) { void heartbeat(); void readTable(); } };
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      window.clearInterval(pulse);
      window.clearInterval(poll);
      void supabase.removeChannel(channel);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [active, acceptSnapshot]);

  async function action(label: string, fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(label);
    setNotice('');
    try { await fn(); }
    catch (error) { if (alive.current) setNotice(errorMessage(error)); }
    finally {
      busyRef.current = false;
      if (alive.current) setBusy('');
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = name.trim();
    if (!title || title.length > 100) {
      setNotice('Введите название от 1 до 100 символов.');
      return;
    }
    await action('create', async () => {
      const { error } = await supabase.from('vtt_sessions').insert({
        owner_id: userId, name: title, description: description.trim(),
      });
      if (error) throw error;
      if (!alive.current) return;
      setCreating(false);
      setName('');
      setDescription('');
      await refreshRef.current();
    });
  }

  async function join(session: GameSession, role: Role) {
    await action('join', async () => {
      const { error } = await supabase.rpc('vtt2_join', { p_session: session.id, p_role: role });
      if (error) {
        await refreshRef.current();
        throw error;
      }
      if (!alive.current) {
        await supabase.rpc('vtt2_leave', { p_session: session.id });
        return;
      }
      const joined = { session, role };
      activeRef.current = joined;
      setSnapshot(null);
      setTableStatus('Подключение к столу…');
      setActive(joined);
    });
  }

  async function leave() {
    const current = activeRef.current;
    if (!current) return;
    await action('leave', async () => {
      let warning = '';
      try {
        const { error } = await supabase.rpc('vtt2_leave', { p_session: current.session.id });
        if (error) throw error;
      } catch (error) {
        warning = 'Вы вышли со стола, но сервер не подтвердил выход: ' + errorMessage(error)
          + ' Место освободится после истечения времени активности.';
      }
      activeRef.current = null;
      if (alive.current) {
        setSnapshot(null);
        setActive(null);
        setNotice(warning);
      }
    });
  }

  async function remove() {
    if (!deleteTarget) return;
    const id = deleteTarget.id;
    await action('delete', async () => {
      const { data, error } = await supabase.from('vtt_sessions')
        .delete().eq('id', id).eq('owner_id', userId).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error('Сессия не найдена или нет права на удаление.');
      if (alive.current) {
        setDeleteTarget(null);
        setSessions(old => old.filter(s => s.id !== id));
        await refreshRef.current();
      }
    });
  }

  if (active) return (
    <Suspense fallback={<section className="panel"><p>Загрузка игрового стола…</p><button onClick={() => void leave()}>Выйти из сессии</button></section>}>
      <Tabletop key={active.session.id} sessionId={active.session.id} sessionName={active.session.name}
        role={active.role} snapshot={snapshot?.sessionId === active.session.id ? snapshot : null}
        tableStatus={tableStatus} leaving={busy === 'leave'} onSnapshot={acceptSnapshot}
        onLeave={leave} onHome={async () => { await leave(); location.hash = ''; }} />
    </Suspense>
  );

  return (
    <section className="sessions-screen">
      <div className="section-bar">
        <h1>Сессии</h1>
        <button onClick={() => { setCreating(v => !v); setNotice(''); }} disabled={!!busy}>{creating ? 'Закрыть форму' : '+ Создать сессию'}</button>
      </div>
      {notice && <p className="notice" role="alert">{notice}</p>}
      {creating && <form className="panel create-form" onSubmit={create}>
        <label>Название<input required maxLength={100} value={name} onChange={e => setName(e.target.value)} placeholder="Название сессии" /></label>
        <label>Описание<textarea rows={3} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} placeholder="Необязательно" /></label>
        <button type="submit" disabled={!!busy || !name.trim()}>{busy === 'create' ? 'Создаём…' : 'Создать'}</button>
      </form>}
      <div className="list-bar"><span className="muted">{loading ? 'Загрузка…' : 'Сессий: ' + sessions.length}</span><button className="secondary" disabled={!!busy} onClick={() => { void refreshRef.current(); }}>Обновить</button></div>
      {listError && <p role="alert" className="notice">Не удалось обновить список: {listError}</p>}
      {!loading && !listError && sessions.length === 0 && <div className="panel empty-list">Пока нет сессий. Создайте первую.</div>}
      <div className="session-list">
        {sessions.map(session => {
          const ownMaster = memberships.some(m => m.session_id === session.id && m.role === 'master'
            && Date.now() - Date.parse(m.seen_at) < 90000);
          const occupied = session.has_master && !ownMaster;
          return <article className="session-card" key={session.id}>
            <div className="section-bar"><h2>{session.name}</h2>{session.owner_id === userId && <span className="role-badge">Создатель</span>}</div>
            {session.description && <p className="session-description">{session.description}</p>}
            <div className="session-meta">
              <span className={session.has_master ? 'occupied' : 'available'}><span aria-hidden="true">● </span>{ownMaster && session.has_master ? 'Вы мастер' : session.has_master ? 'Мастер занят' : 'Мастер свободен'}</span>
              <span>Игроков: {session.players}</span>
            </div>
            <div className="role-actions">
              <button disabled={!!busy || occupied} onClick={() => { void join(session, 'master'); }}>{ownMaster && session.has_master ? 'Вернуться как мастер' : 'Мастер'}</button>
              <button className="secondary" disabled={!!busy} onClick={() => { void join(session, 'player'); }}>Игрок</button>
            </div>
            {session.owner_id === userId && <button className="danger" disabled={!!busy} onClick={() => { setDeleteTarget(session); setNotice(''); }}>Удалить сессию</button>}
          </article>;
        })}
      </div>
      {deleteTarget && <div className="modal-backdrop"><section className="panel confirmation" role="dialog" aria-modal="true" aria-labelledby="delete-heading">
        <h2 id="delete-heading">Удалить сессию?</h2><p>«{deleteTarget.name}» и состояние её стола будут удалены для всех участников.</p>
        {notice && <p className="notice" role="alert">{notice}</p>}
        <div className="role-actions"><button className="secondary" disabled={!!busy} onClick={() => { setDeleteTarget(null); setNotice(''); }}>Отмена</button><button className="danger filled" disabled={!!busy} onClick={() => { void remove(); }}>{busy === 'delete' ? 'Удаляем…' : 'Удалить'}</button></div>
      </section></div>}
    </section>
  );
}
