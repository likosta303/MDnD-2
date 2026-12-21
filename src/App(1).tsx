import { useEffect, useState } from 'react';
import { connectGuest, errorMessage } from './services/supabase';
import { Sessions } from './sessions/Sessions';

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
    const onHashChange = () => setRoute(location.hash.slice(1));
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
      ) : section ? (
        <section className="panel"><h1>{section.name}</h1><p>{section.description}</p><p>Раздел находится в разработке.</p></section>
      ) : (
        <>
          <section className="hero"><p className="eyebrow">DUNGEONS &amp; DRAGONS · 2014</p><h1>MDnD</h1><p>Виртуальный игровой стол</p></section>
          <nav>{sections.map(s => <a className="tile" href={'#' + s.id} key={s.id}><span aria-hidden="true">{s.icon}</span><h2>{s.name}</h2><p>{s.description}</p></a>)}</nav>
        </>
      )}
      <footer>MDnD 2.0 · Alpha 0.2.0</footer>
    </main>
  );
}
