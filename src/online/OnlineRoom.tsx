import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Crown, Eye, EyeOff, LogOut, Play, Send, Users, Vote, X } from 'lucide-react';
import { categories } from '../data/words';
import { maxImposters, MIN_PLAYERS } from '../lib/game';
import { WordPhoto } from '../WordPhoto';
import { MAX_CLUE, MAX_NAME, type RoomView, type Settings } from './engine';

const SESSION = 'ii-room';
const NAME = 'ii-name';
export const POLL_MS = 1500;
export const DISCUSS_SECONDS = 120;

type Session = { code: string; token: string };
type Reply = { view?: RoomView; token?: string; left?: boolean; error?: string; status: number };

const store = (kind: 'local' | 'session') => { try { return kind === 'local' ? window.localStorage : window.sessionStorage; } catch { return null; } };
const readSession = (): Session | null => { try { return JSON.parse(store('session')?.getItem(SESSION) || 'null'); } catch { return null; } };
export const invitedCode = (): string => new URLSearchParams(window.location.search).get('room')?.toUpperCase().slice(0, 4) ?? '';

async function call(body: object): Promise<Reply> {
  try {
    const res = await fetch('/api/room', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({ error: 'The game server did not answer.' }));
    return { ...data, status: res.status };
  } catch {
    return { error: 'No connection. Check your internet.', status: 0 };
  }
}

const categoryName = (id: string) => categories.find(c => c.id === id)?.name ?? id;

export function OnlineRoom({ onExit }: { onExit: () => void }) {
  const [session, setSession] = useState<Session | null>(readSession);
  const [view, setView] = useState<RoomView | null>(null);
  const [name, setName] = useState(() => store('local')?.getItem(NAME) ?? '');
  const [code, setCode] = useState(invitedCode);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  const [clue, setClue] = useState('');
  const [target, setTarget] = useState('');
  const [guess, setGuess] = useState('');
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now);
  // Bumped by every action so a slower, older poll can't overwrite a newer view.
  const version = useRef(0);

  const forget = useCallback(() => {
    store('session')?.removeItem(SESSION);
    setSession(null);
    setView(null);
  }, []);

  useEffect(() => {
    if (!session) return;
    let stopped = false;
    let timer = 0;
    const poll = async () => {
      const sent = version.current;
      const reply = await call({ op: 'poll', ...session });
      if (stopped) return;
      if (reply.status === 403 || reply.status === 404) { setError(reply.error ?? 'The room has closed.'); forget(); return; }
      setOffline(!reply.view);
      if (reply.view && sent === version.current) setView(reply.view);
      setNow(Date.now());
      timer = window.setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [session, forget]);

  const phase = view?.phase;
  const round = view?.round;
  useEffect(() => { setShown(false); setTarget(''); setGuess(''); setClue(''); setError(''); }, [phase, round]);

  async function enter(op: 'create' | 'join') {
    if (!name.trim()) { setError('Enter your name.'); return; }
    if (op === 'join' && code.trim().length !== 4) { setError('Room codes have 4 letters.'); return; }
    setBusy(true);
    setError('');
    const reply = await call({ op, name, code });
    setBusy(false);
    if (!reply.view || !reply.token) { setError(reply.error ?? 'Could not enter the room.'); return; }
    store('local')?.setItem(NAME, name.trim());
    const next = { code: reply.view.code, token: reply.token };
    store('session')?.setItem(SESSION, JSON.stringify(next));
    setView(reply.view);
    setSession(next);
  }

  async function act(action: object): Promise<boolean> {
    if (!session) return false;
    setBusy(true);
    setError('');
    version.current++;
    const reply = await call({ op: 'action', ...session, action });
    version.current++;
    setBusy(false);
    if (reply.left) { forget(); return true; }
    if (reply.view) { setView(reply.view); return true; }
    setError(reply.error ?? 'That did not work.');
    return false;
  }

  const alert = error && <p className="pool-warning" role="alert">{error}</p>;

  if (!session) {
    return (
      <div className="narrow-page room-page">
        <button className="btn btn-ghost btn-md" onClick={onExit}><ArrowLeft size={16} /> Back</button>
        <div className="page-title"><span className="eyebrow">PLAY ONLINE</span><h1>Gather your mandli.</h1><p>Everyone uses their own phone. One person creates a room and shares the code.</p></div>
        <div className="panel room-entry">
          <label className="field-label">YOUR NAME<input value={name} maxLength={MAX_NAME} onChange={e => setName(e.target.value)} placeholder="e.g. Asha" /></label>
          <button className="btn btn-primary btn-lg full-width" disabled={busy} onClick={() => enter('create')}><Crown size={17} /> Create a room</button>
          <div className="room-or"><span>or join one</span></div>
          <label className="field-label">ROOM CODE<input className="code-input" value={code} maxLength={4} autoCapitalize="characters" autoComplete="off" onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} placeholder="ABCD" /></label>
          <button className="btn btn-outline btn-lg full-width" disabled={busy} onClick={() => enter('join')}><Users size={17} /> Join room</button>
          {alert}
        </div>
      </div>
    );
  }

  if (!view) return <div className="narrow-page room-page"><p role="status">Joining room {session.code}…</p></div>;

  const me = view.players.find(p => p.id === view.you);
  const isHost = view.you === view.hostId;
  const inRound = !!me?.playing;
  const playing = view.players.filter(p => p.playing);
  const byId = (id: string) => view.players.find(p => p.id === id)?.name ?? 'A player who left';
  const imposter = !!view.card?.imposter;
  const secondsLeft = Math.max(0, DISCUSS_SECONDS - Math.floor((now - view.phaseStartedAt) / 1000));
  const link = `${window.location.origin}/?room=${view.code}`;
  const setSettings = (settings: Partial<Settings>) => act({ type: 'settings', settings });
  const limit = maxImposters(Math.max(MIN_PLAYERS, view.players.length));

  const avatar = (p: { id: string; name: string }) => <span className={`player-avatar avatar-${view.players.findIndex(x => x.id === p.id) % 6}`}>{p.name.charAt(0).toUpperCase()}</span>;

  const scoreboard = (
    <section className="panel scoreboard">
      <div className="section-heading"><div><h3>Leaderboard</h3><p>Points carry over while the room is open.</p></div></div>
      <ol>{[...view.players].sort((a, b) => b.score - a.score).map((p, i) => <li key={p.id}><span className="rank">{i + 1}</span>{avatar(p)}<b>{p.name}</b>{p.points > 0 && <em>+{p.points}</em>}<strong>{p.score}</strong></li>)}</ol>
    </section>
  );

  return (
    <div className="narrow-page room-page">
      <div className="room-bar">
        <span className="game-pill">ROOM {view.code}</span>
        {view.round > 0 && <span className="round-count">ROUND {view.round}</span>}
        <button className="btn btn-ghost btn-sm" onClick={() => act({ type: 'leave' })}><LogOut size={14} /> Leave</button>
      </div>
      {offline && <p className="pool-warning" role="status">Reconnecting…</p>}

      {view.phase === 'lobby' && <>
        <section className="panel room-code-panel">
          <span className="eyebrow">ROOM CODE</span>
          <h2 className="room-code">{view.code}</h2>
          <button className="btn btn-outline btn-md" onClick={() => { void navigator.clipboard?.writeText(link); setCopied(true); }}><Copy size={15} /> {copied ? 'Link copied' : 'Copy invite link'}</button>
        </section>
        <section className="panel">
          <div className="section-heading"><div><h3><Users size={17} /> Players</h3><p>{view.players.length < MIN_PLAYERS ? `Waiting for ${MIN_PLAYERS - view.players.length} more.` : 'Ready when the host is.'}</p></div><span className="selection-count">{view.players.length}/12</span></div>
          <ul className="member-list">{view.players.map(p => <li key={p.id}>{avatar(p)}<b>{p.name}{p.id === view.you ? ' (you)' : ''}</b>{p.id === view.hostId && <span className="role-badge">HOST</span>}{p.away && <small>away</small>}{isHost && p.id !== view.you && <button className="icon-btn" aria-label={`Remove ${p.name}`} onClick={() => act({ type: 'kick', targetId: p.id })}><X size={15} /></button>}</li>)}</ul>
        </section>
        {isHost ? <section className="panel settings-panel">
          <div className="setting-row"><span><b>Imposters</b><small>More than one needs 5 or more players.</small></span><select aria-label="Imposters" value={Math.min(view.settings.imposters, limit)} onChange={e => setSettings({ imposters: Number(e.target.value) })}>{Array.from({ length: limit }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></div>
          <div className="setting-row"><span><b>Word difficulty</b></span><select aria-label="Word difficulty" value={view.settings.difficulty} onChange={e => setSettings({ difficulty: e.target.value as Settings['difficulty'] })}><option>Any</option><option>Easy</option><option>Medium</option><option>Hard</option></select></div>
          <p className="field-label">CATEGORIES <small>(none picked means a surprise mix)</small></p>
          <div className="category-chips">{categories.map(c => { const on = view.settings.categories.includes(c.id); return <button key={c.id} className={`pick-chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setSettings({ categories: on ? view.settings.categories.filter(x => x !== c.id) : [...view.settings.categories, c.id] })}>{c.name}</button>; })}</div>
          <button className="btn btn-primary btn-lg full-width" disabled={busy || view.players.length < MIN_PLAYERS} onClick={() => act({ type: 'start' })}><Play size={16} /> Deal the cards</button>
        </section> : <p className="waiting" role="status">Waiting for {byId(view.hostId)} to deal the cards…</p>}
        {view.players.some(p => p.score > 0) && scoreboard}
      </>}

      {view.card && <section className="seen-bar" aria-live="polite">
        <b>{playing.every(p => p.seen) ? 'Everyone has seen their card' : `${playing.filter(p => p.seen).length} of ${playing.length} have seen their card`}</b>
        <ul>{playing.map(p => <li key={p.id} className={p.seen ? 'seen' : ''}>{p.seen ? <Check size={13} /> : <EyeOff size={13} />}<span>{p.name}</span><small>{p.seen ? 'seen' : 'not seen'}</small></li>)}</ul>
      </section>}

      {view.card && <section className={`secret-card room-card ${shown ? 'revealed' : ''} ${shown && imposter ? 'imposter-card' : ''}`}>
        {shown ? <div className="revealed-content" role="region" aria-label="Your secret card">
          {imposter
            ? <><span className="role-label">YOUR ROLE</span><h2>You're the <em>Imposter.</em></h2><p>Listen to the clues and blend in.</p></>
            : <><span className="role-label">YOUR SECRET WORD</span><h2 className="secret-word-title">{view.card.word}</h2><WordPhoto word={view.card.word!} category={view.card.category!} /><span className="role-badge">{categoryName(view.card.category!)}</span></>}
          <button className="btn btn-outline btn-sm" onClick={() => setShown(false)}><EyeOff size={14} /> Hide</button>
        </div> : <button className="card-reveal-action" onClick={() => { setShown(true); if (!me?.seen) void act({ type: 'seen' }); }}><span className="reveal-eye"><Eye size={25} /></span><b>Tap to see your card</b><small>Keep your screen to yourself</small></button>}
      </section>}

      {view.phase !== 'lobby' && view.phase !== 'result' && !inRound && <p className="waiting" role="status">A round is running. You'll be dealt in next time.</p>}

      {view.phase === 'clues' && <section className="panel">
        <div className="section-heading"><div><h3>Drop your clues</h3><p>Say them out loud, or type them here.</p></div><span className="selection-count" role="timer">{Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}</span></div>
        <ul className="clue-feed" aria-live="polite">{view.clues.length === 0 && <li className="empty">No typed clues yet.</li>}{view.clues.map((c, i) => <li key={i} className={c.playerId === view.you ? 'mine' : ''}><b>{byId(c.playerId)}</b><span>{c.text}</span></li>)}</ul>
        {inRound && <form className="clue-form" onSubmit={e => { e.preventDefault(); if (clue.trim()) void act({ type: 'clue', text: clue }).then(ok => ok && setClue('')); }}>
          <input aria-label="Your clue" value={clue} maxLength={MAX_CLUE} onChange={e => setClue(e.target.value)} placeholder="Type a clue…" />
          <button className="btn btn-primary btn-md" disabled={busy || !clue.trim()} aria-label="Send clue"><Send size={16} /></button>
        </form>}
        {isHost ? <button className="btn btn-dark btn-lg full-width" disabled={busy} onClick={() => act({ type: 'openVoting' })}><Vote size={17} /> Start voting</button> : <p className="waiting">The host starts the vote.</p>}
      </section>}

      {view.phase === 'voting' && <section className="panel">
        <div className="section-heading"><div><h3>Who is the imposter?</h3><p>{playing.filter(p => p.voted).length} of {playing.length} have voted.</p></div></div>
        {inRound && !view.yourVote && <>
          <div className="vote-grid">{playing.filter(p => p.id !== view.you).map(p => <button key={p.id} className={`vote-card ${target === p.id ? 'selected' : ''}`} aria-pressed={target === p.id} onClick={() => setTarget(p.id)}>{avatar(p)}<b>{p.name}</b></button>)}</div>
          <button className="btn btn-primary btn-lg full-width" disabled={busy || !target} onClick={() => act({ type: 'vote', targetId: target })}><Check size={17} /> Lock my vote</button>
        </>}
        {view.yourVote && <p className="waiting" role="status">You voted for {byId(view.yourVote)}. Waiting for the others…</p>}
        {view.clues.length > 0 && <ul className="clue-feed">{view.clues.map((c, i) => <li key={i}><b>{byId(c.playerId)}</b><span>{c.text}</span></li>)}</ul>}
        {isHost && <button className="btn btn-ghost btn-md full-width" disabled={busy} onClick={() => act({ type: 'closeVoting' })}>Count the votes now</button>}
        {isHost && playing.filter(p => p.away && !p.voted && p.id !== view.you).map(p => <button key={p.id} className="btn btn-outline btn-md full-width" disabled={busy} onClick={() => act({ type: 'kick', targetId: p.id })}><X size={15} /> {p.name} is away: remove them</button>)}
      </section>}

      {view.phase === 'guess' && <section className="panel guess-panel">
        <span className="eyebrow">CAUGHT!</span>
        <h2>{view.accusedIds.map(byId).join(' and ')} {view.accusedIds.length > 1 ? 'were' : 'was'} the imposter.</h2>
        {view.accusedIds.includes(view.you) ? <form onSubmit={e => { e.preventDefault(); if (guess.trim()) void act({ type: 'guess', text: guess }); }}>
          <p>One last chance: guess the secret word to steal the round.</p>
          <input aria-label="Your guess" value={guess} maxLength={MAX_CLUE} onChange={e => setGuess(e.target.value)} placeholder="The secret word is…" />
          <button className="btn btn-primary btn-lg full-width" disabled={busy || !guess.trim()}>Guess</button>
          <button type="button" className="btn btn-ghost btn-md full-width" onClick={() => act({ type: 'skipGuess' })}>Give up</button>
        </form> : <><p>They get one chance to guess the secret word.</p>{isHost && <button className="btn btn-ghost btn-md" onClick={() => act({ type: 'skipGuess' })}>Skip the guess</button>}</>}
      </section>}

      {view.phase === 'result' && view.result && <>
        <section className="panel result-panel">
          <span className="eyebrow">THE MOMENT OF TRUTH</span>
          <h2>{view.result.guess?.right ? 'The imposter guessed it!' : view.result.caught ? 'Imposter caught!' : 'The imposter got away.'}</h2>
          <div className="result-word-card"><span className="role-label">THE SECRET WORD WAS</span><h2>{view.result.word}</h2><span className="result-category">{categoryName(view.result.category)}</span></div>
          <p>Imposter: <b>{view.result.imposterIds.map(byId).join(', ')}</b></p>
          {view.result.guess && <p>Their guess: <b>{view.result.guess.text}</b></p>}
          <ul className="vote-list">{Object.entries(view.result.votes).map(([voter, choice]) => <li key={voter}>{byId(voter)} → <b>{byId(choice)}</b></li>)}</ul>
        </section>
        {scoreboard}
        {isHost ? <div className="result-actions"><button className="btn btn-primary btn-lg" disabled={busy} onClick={() => act({ type: 'start' })}><Play size={16} /> Next round</button><button className="btn btn-outline btn-lg" disabled={busy} onClick={() => act({ type: 'lobby' })}>Change settings</button></div> : <p className="waiting">Waiting for the host to start the next round…</p>}
      </>}
      {alert}
    </div>
  );
}
