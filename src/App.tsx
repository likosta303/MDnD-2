import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { connectGuest, errorMessage } from './services/supabase';
import { Sessions } from './sessions/Sessions';
const Bestiary = lazy(() => import('./bestiary/Bestiary').then(m => ({ default: m.Bestiary })));
const Characters = lazy(() => import('./characters/Characters').then(m => ({ default: m.Characters })));

const sections = [
  { id: 'sessions', name: 'Сессии', icon: '◇', description: 'Игровые миры и приключения' },
  { id: 'characters', name: 'Персонажи', icon: '♙', description: 'Листы героев' },
  { id: 'bestiary', name: 'Бестиарий', icon: '✧', description: 'Коллекция существ' },
];

export function App() {
  const [route, setRoute] = useState(location.hash.slice(1));
  const [userId, setUserId] = useState<string | null>(null);
  const [status, setStatus] = useState('Подключение…');
  const [failed, setFailed] = useState(false);
  const characterDirty = useRef(false);
  const bestiaryDirty = useRef(false);
  const onBestiaryDirty = useCallback((dirty: boolean) => { bestiaryDirty.current = dirty; }, []);
  const onCharacterDirty = useCallback((dirty: boolean) => { characterDirty.current = dirty; }, []);

  function connect() {
    setFailed(false);
    setStatus('Подключение…');
    connectGuest().then(id => {
      setUserId(id);
      setStatus('Гостевой вход выполнен');
    }).catch(error => {
      setUserId(null);
      setFailed(true);
      setStatus(errorMessage(error));
    });
  }

  useEffect(() => {
    connect();
    const onHashChange = () => {
      const next = location.hash.slice(1);
      if (next !== 'characters' && characterDirty.current) {
        if (!window.confirm('Покинуть лист персонажа без сохранения?')) {
          history.replaceState(null, '', '#characters');
          return;
        }
        characterDirty.current = false;
      }
      if (next !== 'bestiary' && bestiaryDirty.current) {
        if (!window.confirm('Покинуть карточку существа без сохранения?')) {
          history.replaceState(null, '', '#bestiary');
          return;
        }
        bestiaryDirty.current = false;
      }
      setRoute(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const section = sections.find(s => s.id === route);
  return (
    <main>
      <header><a className="brand" href="#">MDnD</a>{section && <a href="#">На главную</a>}</header>
      <div className={'status' + (failed ? ' error-text' : '')} role="status">
        {status}{failed && <button onClick={connect}>Повторить</button>}
      </div>
      {section?.id === 'sessions' ? (
        userId ? <Sessions userId={userId} /> :
          <section className="panel"><h1>Сессии</h1><p>Для доступа к сессиям нужен гостевой вход.</p></section>
      ) : section?.id === 'characters' ? (
        userId ? <Suspense fallback={<section className="panel">Загрузка листов…</section>}><Characters userId={userId} onDirtyChange={onCharacterDirty} /></Suspense> :
          <section className="panel"><h1>Персонажи</h1><p>Для доступа к персонажам нужен гостевой вход.</p></section>
      ) : section?.id === 'bestiary' ? (
        userId ? <Suspense fallback={<section className="panel">Загрузка бестиария…</section>}><Bestiary userId={userId} onDirtyChange={onBestiaryDirty} /></Suspense> :
          <section className="panel"><h1>Бестиарий</h1><p>Для доступа к бестиарию нужен гостевой вход.</p></section>
      ) : section ? (
        <section className="panel"><h1>{section.name}</h1><p>{section.description}</p><p>Раздел находится в разработке.</p></section>
      ) : (
        <>
          <section className="hero"><p className="eyebrow">DUNGEONS &amp; DRAGONS · 2014</p><h1>MDnD</h1><p>Виртуальный игровой стол</p></section>
          <nav>{sections.map(s => <a className="tile" href={'#' + s.id} key={s.id}><span aria-hidden="true">{s.icon}</span><h2>{s.name}</h2><p>{s.description}</p></a>)}</nav>
        </>
      )}
      <footer>MDnD 2.0 · Alpha 0.14.1</footer>
    </main>
  );
}



