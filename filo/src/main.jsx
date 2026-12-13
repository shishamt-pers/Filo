import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Call } from '../src.jsx';
import './styles.css';

const subjects = ['Physics', 'Chemistry', 'Biology', 'Science', 'Maths', 'English'];
const studentAccountBehaviours = ['New', 'Flagged', 'Normal', 'Marked for deletion', 'Suspended'];
const tutorAccountBehaviours = ['Not activated', ...studentAccountBehaviours];
const tutorReviewStatuses = ['Good', 'Average', 'Not acceptable'];
const initialPath = window.location.pathname;
const initialCallRoom = initialPath.match(/^\/call\/([a-zA-Z0-9_-]{3,80})\/?$/)?.[1] || '';
const randomRoomId = () => crypto.randomUUID().replaceAll('-', '');

async function request(path, { token, ...options } = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options?.headers,
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

function Brand({ light = false }) {
  return (
    <a className={`brand${light ? ' brand-light' : ''}`} href="/" aria-label="Filo home">
      <span className="brand-mark">f</span>
      <span>filo</span>
    </a>
  );
}

function Header({ onOpenAuth }) {
  return (
    <header className="site-header">
      <Brand />
      <nav className="desktop-nav" aria-label="Main navigation">
        <a href="#how">How it works</a>
        <a href="#tutors">For tutors</a>
      </nav>
      <div className="header-actions">
        <button className="button button-quiet" onClick={() => onOpenAuth('login', 'student')}>Log in</button>
        <button className="button button-small button-dark" onClick={() => onOpenAuth('signup', 'student')}>Get started <span aria-hidden="true">↗</span></button>
      </div>
    </header>
  );
}

function SubjectPicker({ value, onChange, label = 'Subjects you teach' }) {
  function toggleSubject(subject) {
    onChange(value.includes(subject)
      ? value.filter((selected) => selected !== subject)
      : [...value, subject]);
  }

  return (
    <fieldset className="subject-picker">
      <legend>{label}</legend>
      <div className="subject-options">
        {subjects.map((subject) => (
          <label className={value.includes(subject) ? 'selected' : ''} key={subject}>
            <input type="checkbox" checked={value.includes(subject)} onChange={() => toggleSubject(subject)} />
            <span>{subject}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function HeroArtwork() {
  return (
    <div className="hero-art" aria-label="A student getting a little help from a tutor">
      <div className="art-sun" />
      <div className="art-sticker sticker-top">✳</div>
      <div className="art-sticker sticker-bottom">✦</div>
      <div className="art-orbit orbit-one" />
      <div className="art-orbit orbit-two" />
      <div className="art-board">
        <div className="board-head">
          <span className="board-dot" />
          <span className="board-dot" />
          <span className="board-dot" />
          <span className="board-title">a little help, right on time</span>
        </div>
        <div className="board-question">
          <span className="question-label">TODAY'S QUESTION</span>
          <strong>Why does the moon<br />change shape?</strong>
          <span className="scribble-line" />
        </div>
        <div className="board-reply">
          <div className="avatar avatar-tutor">M</div>
          <div><strong>Meet Maya</strong><span>Science tutor · online now</span></div>
          <span className="online-dot" />
        </div>
      </div>
      <div className="art-bubble">“Ohhh, I get it!”</div>
      <div className="art-plant"><i /><i /><i /><i /><span /></div>
    </div>
  );
}

function Home({ onOpenAuth }) {
  return (
    <div className="home-page">
      <Header onOpenAuth={onOpenAuth} />
      <main>
        <section className="hero-section">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-star">✳</span> GOOD QUESTIONS DESERVE GOOD PEOPLE</div>
            <h1>A little help<br />goes a <span>long way.</span></h1>
            <p className="hero-description">Big question? Small question? Snap it, ask it, and meet a tutor who makes it click.</p>
            <div className="hero-buttons">
              <button className="button button-lime" onClick={() => onOpenAuth('signup', 'student')}>I’m a student <span aria-hidden="true">↗</span></button>
              <button className="button button-outline" onClick={() => onOpenAuth('signup', 'tutor')}>I’m a tutor <span aria-hidden="true">↗</span></button>
            </div>
            <div className="hero-note"><span className="note-avatars"><i>A</i><i>J</i><i>M</i></span><span>Good people. One question at a time.</span></div>
          </div>
          <HeroArtwork />
          <span className="hero-side-note">LEARNING, A LITTLE CLOSER <span>—</span></span>
        </section>

        <section className="how-section" id="how">
          <div className="section-heading">
            <span className="eyebrow">NO BIG PRODUCTION</span>
            <h2>Just ask. Then <span>aha.</span></h2>
          </div>
          <div className="steps-grid">
            <article className="step-card">
              <span className="step-number">01</span>
              <div className="step-icon icon-question">?</div>
              <h3>Bring your question</h3>
              <p>Type it out or share a picture of the bit that has you stuck.</p>
            </article>
            <article className="step-card step-card-lilac">
              <span className="step-number">02</span>
              <div className="step-icon icon-person">↗</div>
              <h3>Meet your tutor</h3>
              <p>Connect one-to-one with someone who knows their stuff.</p>
            </article>
            <article className="step-card step-card-yellow">
              <span className="step-number">03</span>
              <div className="step-icon icon-spark">✳</div>
              <h3>Make it make sense</h3>
              <p>Take it one step at a time, at your pace.</p>
            </article>
          </div>
        </section>

        <section className="tutor-section" id="tutors">
          <div className="tutor-banner">
            <div>
              <span className="eyebrow">FOR THE ONES WHO LOVE TO TEACH</span>
              <h2>Make someone’s<br />“I get it” happen.</h2>
              <p>Share what you know. Help a student feel a little more sure of themselves.</p>
              <button className="button button-dark" onClick={() => onOpenAuth('signup', 'tutor')}>Join as a tutor <span aria-hidden="true">↗</span></button>
            </div>
            <div className="tutor-banner-art"><span>✦</span><div className="tutor-avatar-art">you<span>☺</span></div><i>good things grow<br />when we share</i></div>
          </div>
        </section>
      </main>
      <footer className="site-footer"><Brand /><span>Curious minds, meet kind people.</span><span>© Filo</span></footer>
    </div>
  );
}

function AuthPage({ mode, role, onMode, onRole, onSuccess, onBack }) {
  const [values, setValues] = useState({
    name: '', email: '', classLevel: '', teachesFrom: '5', teachesTo: '12',
    subjects: [], description: '', password: '', confirmPassword: '',
  });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const isTutor = role === 'tutor';
  const isSignup = mode === 'signup';
  const count = useMemo(() => values.description.trim().split(/\s+/).filter(Boolean).length, [values.description]);

  function update(event) {
    setValues((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (isSignup && values.password !== values.confirmPassword) {
      setError('Those passwords don’t match yet.');
      return;
    }
    if (isTutor && isSignup && !values.subjects.length) {
      setError('Choose at least one subject you teach.');
      return;
    }
    if (isTutor && isSignup && (count < 60 || count > 79)) {
      setError('Please keep your introduction between 60 and 79 words.');
      return;
    }
    setBusy(true);
    try {
      const data = await request(`/auth/${isSignup ? 'signup' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify({
          role,
          email: values.email,
          password: values.password,
          ...(isSignup ? {
            name: values.name,
            ...(isTutor ? {
              teachesFrom: values.teachesFrom,
              teachesTo: values.teachesTo,
              subjects: values.subjects,
              description: values.description,
            } : { classLevel: values.classLevel }),
          } : {}),
        }),
      });
      if (data.requiresActivation) {
        localStorage.removeItem('filo-token');
        setNotice(data.message);
        onMode('login');
        return;
      }
      const { token, profile } = data;
      localStorage.setItem('filo-token', token);
      onSuccess(profile);
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-top"><Brand /><button className="button button-quiet" onClick={onBack}>← Back home</button></div>
      <div className="auth-layout">
        <aside className="auth-aside">
          <span className="eyebrow">YOUR NEXT “OH, I GET IT”</span>
          <h1>{isTutor ? 'Good at explaining?' : 'Curious about something?'}</h1>
          <p>{isTutor ? 'There’s a student out there who needs to hear it your way.' : 'There’s a friendly tutor out there who can help it click.'}</p>
          <div className="auth-aside-note"><span>✳</span><p>One question can be the start of something good.</p></div>
          <div className="auth-doodle">f<span>.</span></div>
        </aside>
        <section className="auth-card">
          <div className="role-switch" role="tablist" aria-label="Account type">
            <button className={!isTutor ? 'active' : ''} onClick={() => onRole('student')} role="tab" aria-selected={!isTutor}>Student</button>
            <button className={isTutor ? 'active' : ''} onClick={() => onRole('tutor')} role="tab" aria-selected={isTutor}>Tutor</button>
          </div>
          <div className="auth-title">
            <span className="eyebrow">{isSignup ? 'A GOOD PLACE TO START' : 'GOOD TO SEE YOU AGAIN'}</span>
            <h2>{isSignup ? 'Make yourself at home.' : 'Welcome back.'}</h2>
            <p>{isSignup ? 'A few details and you’re all set.' : 'Pick up right where you left off.'}</p>
          </div>
          <div className="recording-disclosure" role="note">
            <strong>Class recording notice</strong>
            <p>Every live class is recorded automatically, compressed, and securely stored. Recordings are available to the student and teacher who joined that class; authorized Filo administrators can also access them.</p>
          </div>
          <form onSubmit={submit} className="auth-form">
            {isSignup && <label>Your name<input name="name" value={values.name} onChange={update} placeholder={isTutor ? 'How students know you' : 'What should we call you?'} required autoComplete="name" /></label>}
            <label>Email address<input name="email" type="email" value={values.email} onChange={update} placeholder="you@example.com" required autoComplete="email" /></label>
            {isSignup && !isTutor && <label>Your class<select name="classLevel" value={values.classLevel} onChange={update} required><option value="">Select your class</option>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>Class {index + 1}</option>)}</select></label>}
            {isSignup && isTutor && <>
              <div className="form-pair">
                <label>From class<select name="teachesFrom" value={values.teachesFrom} onChange={update}>{Array.from({ length: 8 }, (_, index) => <option key={index + 5} value={index + 5}>Class {index + 5}</option>)}</select></label>
                <label>To class<select name="teachesTo" value={values.teachesTo} onChange={update}>{Array.from({ length: 8 }, (_, index) => <option key={index + 5} value={index + 5}>Class {index + 5}</option>)}</select></label>
              </div>
              <SubjectPicker value={values.subjects} onChange={(selected) => setValues((current) => ({ ...current, subjects: selected }))} />
              <label>A little about your teaching<textarea name="description" value={values.description} onChange={update} rows="4" placeholder="Tell students about you and how you make learning feel..." required /><span className={`word-count${count < 60 || count > 79 ? ' word-count-warn' : ''}`}>{count} / 60–79 words</span></label>
            </>}
            <label>Password<input name="password" type="password" value={values.password} onChange={update} placeholder={isSignup ? 'At least 8 characters' : 'Your password'} minLength={isSignup ? 8 : undefined} required autoComplete={isSignup ? 'new-password' : 'current-password'} /></label>
            {isSignup && <label>Confirm password<input name="confirmPassword" type="password" value={values.confirmPassword} onChange={update} placeholder="Type it one more time" minLength="8" required autoComplete="new-password" /></label>}
            {error && <div className="form-error" role="alert">{error}</div>}
            {notice && <div className="form-notice" role="status">{notice}</div>}
            <button className="button button-lime auth-submit" disabled={busy}>{busy ? 'One moment…' : isSignup ? 'Create my account' : 'Log in'} <span aria-hidden="true">↗</span></button>
          </form>
          <p className="auth-foot">{isSignup ? 'Already have an account?' : 'New to Filo?'} <button onClick={() => onMode(isSignup ? 'login' : 'signup')}>{isSignup ? 'Log in' : 'Create an account'}</button></p>
        </section>
      </div>
    </main>
  );
}

function ProfileForm({ profile, onSave, onClose }) {
  const isTutor = profile.role === 'tutor';
  const savedSubjects = profile.subjects?.length
    ? profile.subjects
    : (profile.subject ? profile.subject.split(',').map((subject) => subject.trim()).filter(Boolean) : []);
  const [values, setValues] = useState({
    name: profile.name || '', email: profile.email || '', classLevel: profile.classLevel || '',
    teachesFrom: profile.teachesFrom || 5, teachesTo: profile.teachesTo || 12,
    subjects: savedSubjects.filter((subject) => subjects.includes(subject)),
    description: profile.description || '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wordTotal = values.description.trim().split(/\s+/).filter(Boolean).length;

  function update(event) {
    setValues((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (isTutor && !values.subjects.length) {
      setError('Choose at least one subject you teach.');
      return;
    }
    setBusy(true);
    try {
      const data = await request('/me', {
        method: 'PUT',
        token: localStorage.getItem('filo-token'),
        body: JSON.stringify(values),
      });
      onSave(data.profile);
      onClose();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="profile-modal" role="dialog" aria-modal="true" aria-labelledby="profile-title">
        <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        <span className="eyebrow">THE DETAILS THAT MAKE YOU, YOU</span>
        <h2 id="profile-title">Your profile</h2>
        <p className="modal-note">Joined {new Date(profile.createdAt).toLocaleDateString()} · Last updated {new Date(profile.updatedAt).toLocaleDateString()}</p>
        <form className="auth-form" onSubmit={submit}>
          <label>Your name<input name="name" value={values.name} onChange={update} required /></label>
          <label>Email address<input name="email" type="email" value={values.email} onChange={update} required /></label>
          {!isTutor && <label>Your class<select name="classLevel" value={values.classLevel} onChange={update}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>Class {index + 1}</option>)}</select></label>}
          {isTutor && <>
            <div className="form-pair">
              <label>From class<select name="teachesFrom" value={values.teachesFrom} onChange={update}>{Array.from({ length: 8 }, (_, index) => <option key={index + 5} value={index + 5}>Class {index + 5}</option>)}</select></label>
              <label>To class<select name="teachesTo" value={values.teachesTo} onChange={update}>{Array.from({ length: 8 }, (_, index) => <option key={index + 5} value={index + 5}>Class {index + 5}</option>)}</select></label>
            </div>
            <SubjectPicker value={values.subjects} onChange={(selected) => setValues((current) => ({ ...current, subjects: selected }))} />
            <label>About your teaching<textarea name="description" value={values.description} onChange={update} rows="4" required /><span className={`word-count${wordTotal < 60 || wordTotal > 79 ? ' word-count-warn' : ''}`}>{wordTotal} / 60–79 words</span></label>
          </>}
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="button button-lime auth-submit" disabled={busy}>{busy ? 'Saving…' : 'Save changes'} <span aria-hidden="true">↗</span></button>
        </form>
      </section>
    </div>
  );
}

function Stars({ value = 0 }) {
  return <span className="stars" aria-label={`${value} out of 5 stars`}>{Array.from({ length: 5 }, (_, index) => <span key={index} className={index < Math.round(value) ? 'star-filled' : ''}>★</span>)}</span>;
}

function ClassHub({ onStartClass, onJoinClass }) {
  const [recordings, setRecordings] = useState([]);
  const [roomCode, setRoomCode] = useState('');
  const [error, setError] = useState('');
  const [playingUrl, setPlayingUrl] = useState('');
  const [loadingId, setLoadingId] = useState('');
  const token = localStorage.getItem('filo-token');

  async function loadRecordings() {
    try {
      const data = await request('/classes/recordings', { token });
      setRecordings(data.sessions || []);
    } catch (loadError) {
      setError(loadError.message);
    }
  }

  useEffect(() => { loadRecordings(); }, []);

  async function playRecording(id) {
    setError('');
    setLoadingId(id);
    try {
      const data = await request(`/classes/recordings/${id}/url`, { token });
      setPlayingUrl(data.url);
    } catch (playError) {
      setError(playError.message);
    } finally {
      setLoadingId('');
    }
  }

  function join(event) {
    event.preventDefault();
    const code = roomCode.trim();
    if (!/^[a-zA-Z0-9_-]{3,80}$/.test(code)) {
      setError('Enter a valid class code.');
      return;
    }
    onJoinClass(code);
  }

  return (
    <section className="class-hub dashboard-card">
      <div className="class-hub-heading">
        <div><span className="eyebrow">YOUR CLASSES</span><h2>Learn together.</h2><p>Start a live class, join by invite code, or revisit a recording.</p></div>
        <button className="button button-dark" onClick={onStartClass}>Start a class <span aria-hidden="true">↗</span></button>
      </div>
      <form className="class-join-form" onSubmit={join}>
        <label htmlFor="class-code">Have an invite code?</label>
        <input id="class-code" value={roomCode} onChange={(event) => setRoomCode(event.target.value)} placeholder="Paste class code" maxLength="80" />
        <button className="button button-quiet">Join class</button>
      </form>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="class-recordings">
        <h3>Past class recordings</h3>
        {!recordings.length ? <p className="class-empty">Your saved recordings will appear here after a class ends.</p> : recordings.map((session) => (
          <div className="class-recording-row" key={session._id}>
            <div><strong>{new Date(session.startedAt).toLocaleDateString()}</strong><span>{new Date(session.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {Math.floor((session.durationSec || 0) / 60)} min</span></div>
            <button className="text-button" onClick={() => playRecording(session._id)} disabled={loadingId === session._id}>{loadingId === session._id ? 'Loading…' : 'Watch recording ↗'}</button>
          </div>
        ))}
      </div>
      {playingUrl && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setPlayingUrl('')}>
        <section className="profile-modal recording-viewer" role="dialog" aria-modal="true" aria-label="Class recording">
          <button className="modal-close" onClick={() => setPlayingUrl('')} aria-label="Close recording">×</button>
          <video src={playingUrl} controls autoPlay playsInline />
          <a className="button button-dark" href={playingUrl} target="_blank" rel="noreferrer">Open or download recording ↗</a>
        </section>
      </div>}
    </section>
  );
}

function Dashboard({ profile: initialProfile, onLogout, onStartClass, onJoinClass }) {
  const [profile, setProfile] = useState(initialProfile);
  const [editing, setEditing] = useState(false);
  const [question, setQuestion] = useState('');
  const [subject, setSubject] = useState('');
  const [image, setImage] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');
  const [availabilitySaving, setAvailabilitySaving] = useState(false);
  const isTutor = profile.role === 'tutor';
  const online = profile.accountStatus === 'online';

  async function setAvailability(status) {
    setError('');
    setAvailabilitySaving(true);
    try {
      const data = await request('/me/status', {
        method: 'PUT',
        token: localStorage.getItem('filo-token'),
        body: JSON.stringify({ status }),
      });
      setProfile(data.profile);
    } catch (statusError) {
      setError(statusError.message);
    } finally {
      setAvailabilitySaving(false);
    }
  }

  function selectImage(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Please choose an image smaller than 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setImage(String(reader.result));
    reader.readAsDataURL(file);
  }

  function startConnect(event) {
    event.preventDefault();
    if (!question.trim() && !image) {
      setError('Add a question or a picture so we know what you need help with.');
      return;
    }
    if (!subject) {
      setError('Choose a subject to continue.');
      return;
    }
    setError('');
    setConnecting(true);
  }

  return (
    <div className="dashboard-page">
      <header className="dashboard-header">
        <Brand />
        <div className="dashboard-user">
          <button className="profile-chip" onClick={() => setEditing(true)}><span className="user-avatar">{profile.name?.[0]?.toUpperCase()}</span><span>{profile.name}<small>{isTutor ? 'Tutor profile' : `Class ${profile.classLevel} student`}</small></span><span className="chevron">⌄</span></button>
          <button className="button button-quiet" onClick={onLogout}>Log out</button>
        </div>
      </header>
      <main className="dashboard-main">
        <ClassHub onStartClass={onStartClass} onJoinClass={onJoinClass} />
        {isTutor && error && <div className="form-error dashboard-error" role="alert">{error}</div>}
        {isTutor ? (
          <div className="tutor-dashboard">
            <section className="welcome-panel">
              <div><span className="eyebrow">YOUR SPACE ON FILO</span><h1>Hi, {profile.name.split(' ')[0]}<span className="greeting-dot">.</span></h1><p>Ready to make a question feel a little smaller?</p></div>
              <div className="welcome-flower">✳</div>
            </section>
            <div className="dashboard-grid">
              <section className="dashboard-card availability-card">
                <div className="card-title-row"><div><span className="eyebrow">YOUR AVAILABILITY</span><h2>{online ? 'You’re online.' : 'You’re offline.'}</h2></div><span className={`status-pill${online ? ' status-online' : ''}`}><i />{profile.accountStatus}</span></div>
                <p>{online ? 'Students can see you’re around.' : 'Switch on when you’re ready to help.'}</p>
                <button className={`availability-toggle${online ? ' is-on' : ''}`} onClick={() => setAvailability(online ? 'offline' : 'online')} aria-pressed={online}><span /></button>
                <span className="toggle-caption">{online ? 'Available to connect' : 'Not available right now'}</span>
              </section>
              <section className="dashboard-card rating-card">
                <span className="eyebrow">YOUR RATINGS</span>
                <div className="rating-number">{Number(profile.rating || 0).toFixed(1)}<small>/ 5</small></div>
                <Stars value={profile.rating} />
                <p>Based on {profile.ratingCount || 0} {profile.ratingCount === 1 ? 'rating' : 'ratings'}</p>
              </section>
              <section className="dashboard-card review-card">
                <span className="eyebrow">TEAM REVIEW</span>
                <div className="review-status"><span className={`review-icon review-${profile.reviewStatus?.toLowerCase().replaceAll(' ', '-')}`}>✳</span><div><h2>{profile.reviewStatus || 'Good'}</h2><p>Your review status from the Filo team</p></div></div>
              </section>
              <section className="dashboard-card about-card">
                <div className="card-title-row"><span className="eyebrow">A LITTLE ABOUT YOU</span><button className="text-button" onClick={() => setEditing(true)}>Edit profile ↗</button></div>
                <p>{profile.description}</p>
                <span className="subject-tag">{(profile.subjects?.length ? profile.subjects : [profile.subject]).filter(Boolean).join(', ')} · Classes {profile.teachesFrom}–{profile.teachesTo}</span>
              </section>
            </div>
          </div>
        ) : (
          <div className="student-dashboard">
            <div className="student-intro"><span className="eyebrow">A QUESTION IS A GREAT PLACE TO START</span><h1>What are we figuring out today<span className="greeting-dot">?</span></h1><p>It doesn’t have to be perfect. Just start wherever you are.</p></div>
            <section className="dashboard-card availability-card student-availability-card">
              <div className="card-title-row"><div><span className="eyebrow">YOUR AVAILABILITY</span><h2>{profile.availability === 'Busy' ? 'You’re busy.' : 'You’re not busy.'}</h2></div></div>
              <p>Set whether you’re available for help. This won’t change automatically.</p>
              <label>Availability<select value={profile.availability || 'Not busy'} disabled={availabilitySaving} onChange={(event) => setAvailability(event.target.value)}><option value="Not busy">Not busy</option><option value="Busy">Busy</option></select></label>
            </section>
            <form className="question-card" onSubmit={startConnect}>
              <div className="question-card-heading"><span className="question-badge">✳</span><div><h2>Your question, your way.</h2><p>Type it out or share a picture of the tricky bit.</p></div></div>
              <label className="question-input-label" htmlFor="student-question">What would you like help with?</label>
              <textarea id="student-question" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="I’m stuck on..." rows="5" disabled={connecting} />
              <div className="question-tools">
                <label className="upload-button"><span>＋</span> Add a picture<input type="file" accept="image/*" capture="environment" onChange={selectImage} disabled={connecting} /></label>
                <span className="upload-help">JPG or PNG · up to 5 MB</span>
              </div>
              {image && <div className="image-preview"><img src={image} alt="Your question upload preview" /><button type="button" onClick={() => setImage('')} aria-label="Remove picture">×</button></div>}
              <div className="subject-row"><label htmlFor="subject">Choose a subject</label><select id="subject" value={subject} onChange={(event) => setSubject(event.target.value)} disabled={connecting}><option value="">Select one</option>{subjects.map((item) => <option value={item} key={item}>{item}</option>)}</select></div>
              {error && <div className="form-error" role="alert">{error}</div>}
              <button className="button button-lime connect-button" type="submit" disabled={connecting}>{connecting ? 'Finding your connection…' : 'Connect to a teacher'} <span aria-hidden="true">{connecting ? '✳' : '↗'}</span></button>
              {connecting && <div className="connecting-panel" role="status"><span className="connecting-spinner" /><div><strong>Connecting you with a tutor</strong><p>We’re getting your {subject.toLowerCase()} question ready. Hang tight, this won’t take long.</p></div></div>}
            </form>
            <p className="privacy-note">Your question is just between you and your tutor.</p>
          </div>
        )}
      </main>
      {editing && <ProfileForm profile={profile} onSave={setProfile} onClose={() => setEditing(false)} />}
    </div>
  );
}

function AdminPage({ onBack }) {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [records, setRecords] = useState({ students: [], tutors: [] });
  const [classSessions, setClassSessions] = useState([]);
  const [liveClasses, setLiveClasses] = useState([]);
  const [playingUrl, setPlayingUrl] = useState('');
  const [tab, setTab] = useState('tutors');
  const [classLoadingId, setClassLoadingId] = useState('');
  const [openId, setOpenId] = useState('');
  const [editor, setEditor] = useState(null);
  const [behaviourFilter, setBehaviourFilter] = useState('All');
  const [busy, setBusy] = useState(false);
  const currentRole = tab === 'students' ? 'student' : 'tutor';
  const currentAccountBehaviours = tab === 'students' ? studentAccountBehaviours : tutorAccountBehaviours;

  async function loadRecords(adminToken = token) {
    const [students, tutors, sessions, live] = await Promise.all([
      request('/admin/students', { token: adminToken }),
      request('/admin/tutors', { token: adminToken }),
      request('/admin/sessions?status=ended', { token: adminToken }),
      request('/admin/live', { token: adminToken }),
    ]);
    setRecords({ students: students.records, tutors: tutors.records });
    setClassSessions(sessions.sessions || []);
    setLiveClasses(live.sessions || []);
  }

  useEffect(() => {
    if (!token) return undefined;
    const refreshTimer = window.setInterval(() => {
      loadRecords().catch((loadError) => setError(loadError.message));
    }, 30 * 1000);
    return () => window.clearInterval(refreshTimer);
  }, [token]);

  async function login(event) {
    event.preventDefault();
    setError('');
    try {
      const data = await request('/auth/admin', { method: 'POST', body: JSON.stringify({ password }) });
      setToken(data.token);
      await loadRecords(data.token);
    } catch (loginError) {
      setError(loginError.message);
    }
  }

  function beginEdit(record) {
    if (openId === record._id) {
      setOpenId('');
      setEditor(null);
      return;
    }
    setOpenId(record._id);
    setEditor({
      name: record.name || '',
      email: record.email || '',
      classLevel: record.classLevel ?? '',
      availability: record.availability || 'Not busy',
      accountStatus: record.accountStatus || 'offline',
      accountBehaviour: record.accountBehaviour || (tab === 'students' ? 'New' : 'Not activated'),
      teachesFrom: record.teachesFrom ?? 5,
      teachesTo: record.teachesTo ?? 12,
      subjects: (record.subjects?.length ? record.subjects : (record.subject ? record.subject.split(',').map((subject) => subject.trim()).filter(Boolean) : []))
        .filter((subject) => subjects.includes(subject)),
      description: record.description || '',
      rating: record.rating ?? 0,
      ratingCount: record.ratingCount ?? 0,
      reviewStatus: record.reviewStatus || 'Good',
    });
  }

  async function saveRecord(event, id) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const updates = currentRole === 'student'
        ? {
          name: editor.name,
          email: editor.email,
          classLevel: Number(editor.classLevel),
          availability: editor.availability,
          accountBehaviour: editor.accountBehaviour,
        }
        : {
          name: editor.name,
          email: editor.email,
          teachesFrom: Number(editor.teachesFrom),
          teachesTo: Number(editor.teachesTo),
          subjects: editor.subjects,
          description: editor.description,
          rating: Number(editor.rating),
          ratingCount: Number(editor.ratingCount),
          accountStatus: editor.accountStatus,
          reviewStatus: editor.reviewStatus,
          accountBehaviour: editor.accountBehaviour,
        };
      const data = await request(`/admin/${currentRole}/${id}`, {
        method: 'PATCH',
        token,
        body: JSON.stringify(updates),
      });
      setRecords((current) => ({
        ...current,
        [tab]: current[tab].map((record) => record._id === id ? data.record : record),
      }));
      setOpenId('');
      setEditor(null);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  function updateEditor(event) {
    setEditor((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function deleteRecord(record) {
    if (!window.confirm(`Permanently delete ${record.name}’s ${tab === 'students' ? 'student' : 'tutor'} account? This cannot be undone.`)) return;
    setError('');
    setBusy(true);
    try {
      await request(`/admin/${currentRole}/${record._id}`, { method: 'DELETE', token });
      setRecords((current) => ({
        ...current,
        [tab]: current[tab].filter((item) => item._id !== record._id),
      }));
      if (openId === record._id) {
        setOpenId('');
        setEditor(null);
      }
    } catch (deleteError) {
      setError(deleteError.message);
    } finally {
      setBusy(false);
    }
  }

  async function playAdminRecording(id) {
    setError('');
    setClassLoadingId(id);
    try {
      const data = await request(`/admin/recording/${id}`, { token });
      setPlayingUrl(data.url);
    } catch (playError) {
      setError(playError.message);
    } finally {
      setClassLoadingId('');
    }
  }

  const accountRecords = records[tab] || [];
  const filteredRecords = behaviourFilter === 'All'
    ? accountRecords
    : accountRecords.filter((record) => (record.accountBehaviour || 'New') === behaviourFilter);
  if (!token) {
    return (
      <main className="admin-login-page">
        <div className="auth-top"><Brand /><button className="button button-quiet" onClick={onBack}>← Back home</button></div>
        <form className="admin-login-card" onSubmit={login}>
          <span className="eyebrow">TEAM ACCESS</span><h1>Admin sign in</h1><p>This area is for the Filo team.</p>
          <label>Admin password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required autoComplete="current-password" /></label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="button button-lime auth-submit">Continue <span>↗</span></button>
        </form>
      </main>
    );
  }
  return (
    <main className="admin-page">
      <header className="dashboard-header"><Brand /><button className="button button-quiet" onClick={() => { setToken(''); setPassword(''); }}>Log out</button></header>
      <section className="admin-content">
        <span className="eyebrow">THE FILO BACK OFFICE</span><h1>Good morning, team.</h1><p>Keep an eye on the people who make Filo feel like Filo.</p>
        <div className="admin-tabs"><button className={tab === 'tutors' ? 'active' : ''} onClick={() => { setTab('tutors'); setOpenId(''); setEditor(null); setBehaviourFilter('All'); }}>Tutors <span>{records.tutors.length}</span></button><button className={tab === 'students' ? 'active' : ''} onClick={() => { setTab('students'); setOpenId(''); setEditor(null); setBehaviourFilter('All'); }}>Students <span>{records.students.length}</span></button><button className={tab === 'classes' ? 'active' : ''} onClick={() => { setTab('classes'); setOpenId(''); setEditor(null); }}>Classes <span>{classSessions.length}</span></button>{tab !== 'classes' && <label className="admin-filter">Account behaviour<select value={behaviourFilter} onChange={(event) => { setBehaviourFilter(event.target.value); setOpenId(''); setEditor(null); }}><option value="All">All</option>{currentAccountBehaviours.map((behaviour) => <option key={behaviour} value={behaviour}>{behaviour}</option>)}</select></label>}<button className="refresh-button" onClick={() => loadRecords().catch((loadError) => setError(loadError.message))}>↻ Refresh</button></div>
        {error && <div className="form-error admin-error" role="alert">{error}</div>}
        {tab === 'classes' ? <div className="admin-class-area">
          <section className="admin-class-card"><div className="card-title-row"><div><span className="eyebrow">LIVE NOW</span><h2>Active classes</h2></div><span>{liveClasses.length} active</span></div>
            {!liveClasses.length ? <p className="class-empty">No active classes.</p> : <div className="admin-live-rows">{liveClasses.map((item) => <div key={item.roomId}><code>{item.roomId}</code><span>{item.participants} participant{item.participants === 1 ? '' : 's'}</span><span>{Math.floor((item.elapsedSec || 0) / 60)} min</span></div>)}</div>}
          </section>
          <section className="admin-class-card"><div className="card-title-row"><div><span className="eyebrow">CLASS HISTORY</span><h2>Recent classes</h2></div><span>Latest {classSessions.length}</span></div>
            {!classSessions.length ? <p className="class-empty">Completed classes will appear here.</p> : <div className="admin-class-history">{classSessions.map((item) => <div className="admin-class-history-row" key={item._id}><div><strong>{new Date(item.startedAt).toLocaleString()}</strong><span>{item.participants?.map((participant) => participant.role).join(' & ') || 'Class'} · {Math.floor((item.durationSec || 0) / 60)} min</span></div>{item.recordingKey ? <button className="text-button" onClick={() => playAdminRecording(item._id)} disabled={classLoadingId === item._id}>{classLoadingId === item._id ? 'Loading…' : 'Watch recording ↗'}</button> : <span>Recording unavailable</span>}</div>)}</div>}
          </section>
        </div> : <>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead><tr><th>Name & email</th><th>{tab === 'tutors' ? 'Availability' : 'Class'}</th><th>{tab === 'tutors' ? 'Team review & account behaviour' : 'Account behaviour & availability'}</th><th>Last updated</th><th /></tr></thead>
            <tbody>{filteredRecords.map((record) => (
              <React.Fragment key={record._id}>
                <tr>
                  <td><strong>{record.name}</strong><small>{record.email}</small></td>
                  <td>{tab === 'tutors' ? <span className={`status-pill${record.accountStatus === 'online' ? ' status-online' : ''}`}><i />{record.accountStatus}</span> : `Class ${record.classLevel}`}</td>
                  <td>{tab === 'tutors' ? <>{record.reviewStatus || 'Good'}<small>Account behaviour: {record.accountBehaviour || 'New'}</small></> : <>{record.accountBehaviour || 'New'}<small>Availability: {record.availability || 'Not busy'}</small></>}</td>
                  <td>{new Date(record.updatedAt).toLocaleDateString()}</td>
                  <td className="admin-row-actions"><button className="text-button" onClick={() => beginEdit(record)}>{openId === record._id ? 'Close' : 'Manage ↗'}</button><button className="text-button delete-account-button" onClick={() => deleteRecord(record)} disabled={busy}>Delete</button></td>
                </tr>
                {openId === record._id && editor && <tr className="admin-editor-row"><td colSpan="5">
                  <form className="admin-editor" onSubmit={(event) => saveRecord(event, record._id)}>
                    <div className="admin-editor-heading"><strong>Manage {record.name}’s record</strong><p>Update account details and review statuses. Passwords are never shown here.</p></div>
                    <div className="admin-editor-fields">
                      <label>Name<input name="name" value={editor.name} onChange={updateEditor} required /></label>
                      <label>Email address<input name="email" type="email" value={editor.email} onChange={updateEditor} required /></label>
                      {tab === 'students' ? <>
                        <label>Class<select name="classLevel" value={editor.classLevel} onChange={updateEditor}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>Class {index + 1}</option>)}</select></label>
                        <label>Account behaviour<select name="accountBehaviour" value={editor.accountBehaviour} onChange={updateEditor}>{currentAccountBehaviours.map((behaviour) => <option key={behaviour} value={behaviour}>{behaviour}</option>)}</select></label>
                        <label>Availability<select name="availability" value={editor.availability} onChange={updateEditor}>{['Not busy', 'Busy'].map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
                      </> : <>
                        <div className="form-pair">
                          <label>Teaches from class<select name="teachesFrom" value={editor.teachesFrom} onChange={updateEditor}>{Array.from({ length: 8 }, (_, index) => <option key={index + 5} value={index + 5}>Class {index + 5}</option>)}</select></label>
                          <label>Teaches to class<select name="teachesTo" value={editor.teachesTo} onChange={updateEditor}>{Array.from({ length: 8 }, (_, index) => <option key={index + 5} value={index + 5}>Class {index + 5}</option>)}</select></label>
                        </div>
                        <SubjectPicker value={editor.subjects} onChange={(selected) => setEditor((current) => ({ ...current, subjects: selected }))} />
                        <label className="admin-editor-wide">About the tutor<textarea name="description" value={editor.description} onChange={updateEditor} rows="4" required /></label>
                        <div className="form-pair">
                          <label>Rating<input name="rating" type="number" min="0" max="5" step="0.1" value={editor.rating} onChange={updateEditor} /></label>
                          <label>Rating count<input name="ratingCount" type="number" min="0" step="1" value={editor.ratingCount} onChange={updateEditor} /></label>
                        </div>
                        <label>Availability<select name="accountStatus" value={editor.accountStatus} onChange={updateEditor}>{['online', 'offline', 'busy'].map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
                        <label>Team review<select name="reviewStatus" value={editor.reviewStatus} onChange={updateEditor}>
                          {[...tutorReviewStatuses, ...(editor.reviewStatus && !tutorReviewStatuses.includes(editor.reviewStatus) ? [editor.reviewStatus] : [])].map((status) => <option key={status} value={status}>{status}</option>)}
                        </select></label>
                        <label>Account behaviour<select name="accountBehaviour" value={editor.accountBehaviour} onChange={updateEditor}>{currentAccountBehaviours.map((behaviour) => <option key={behaviour} value={behaviour}>{behaviour}</option>)}</select></label>
                      </>}
                    </div>
                    <div className="admin-editor-actions"><button className="button button-lime" disabled={busy}>{busy ? 'Saving…' : 'Save changes'} <span>↗</span></button><button type="button" className="button button-quiet" onClick={() => { setOpenId(''); setEditor(null); setError(''); }}>Cancel</button></div>
                  </form>
                </td></tr>}
              </React.Fragment>
            ))}{!filteredRecords.length && <tr><td className="empty-admin" colSpan="5">{accountRecords.length ? `No ${tab} match this account behaviour.` : `No ${tab} have signed up yet.`}</td></tr>}</tbody>
          </table>
        </div>
        <p className="admin-hint">New accounts automatically change to Normal after three days unless their account behaviour has been changed.</p>
        </>}
      </section>
      {playingUrl && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setPlayingUrl('')}>
        <section className="profile-modal recording-viewer" role="dialog" aria-modal="true" aria-label="Class recording">
          <button className="modal-close" onClick={() => setPlayingUrl('')} aria-label="Close recording">×</button>
          <video src={playingUrl} controls autoPlay playsInline />
          <a className="button button-dark" href={playingUrl} target="_blank" rel="noreferrer">Open or download recording ↗</a>
        </section>
      </div>}
    </main>
  );
}

function App() {
  const savedToken = localStorage.getItem('filo-token');
  const initialPage = initialPath === '/admin' ? 'admin'
    : initialPath === '/auth' ? 'auth'
      : initialCallRoom ? (savedToken ? 'call' : 'auth')
        : 'home';
  const [page, setPage] = useState(initialPage);
  const [mode, setMode] = useState(new URLSearchParams(window.location.search).get('mode') || 'signup');
  const [role, setRole] = useState(new URLSearchParams(window.location.search).get('role') || 'student');
  const [profile, setProfile] = useState(null);
  const [returnToCall, setReturnToCall] = useState(initialCallRoom && !savedToken ? initialPath : '');
  const [checkingSession, setCheckingSession] = useState(initialPage === 'call');

  useEffect(() => {
    if (!['home', 'call'].includes(page) || (page === 'call' && profile)) return;
    const token = localStorage.getItem('filo-token');
    if (!token) {
      if (page === 'call') {
        setReturnToCall(window.location.pathname);
        setPage('auth');
      }
      return;
    }
    if (page === 'call') setCheckingSession(true);
    request('/me', { token })
      .then(({ profile: savedProfile }) => {
        setProfile(savedProfile);
        if (page === 'home') setPage('dashboard');
      })
      .catch(() => {
        localStorage.removeItem('filo-token');
        if (page === 'call') {
          setReturnToCall(window.location.pathname);
          setPage('auth');
        }
      })
      .finally(() => setCheckingSession(false));
  }, [page, profile]);

  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      if (path === '/admin') setPage('admin');
      else if (path === '/auth') setPage('auth');
      else if (path.startsWith('/call/')) {
        setReturnToCall('');
        setPage(localStorage.getItem('filo-token') ? 'call' : 'auth');
      } else setPage(profile ? 'dashboard' : 'home');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [profile]);

  function openAuth(nextMode, nextRole) {
    setMode(nextMode);
    setRole(nextRole);
    setPage('auth');
    window.history.pushState({}, '', `/auth?mode=${nextMode}&role=${nextRole}`);
  }

  function logout() {
    const token = localStorage.getItem('filo-token');
    if (profile?.role === 'tutor' && token) {
      request('/me/status', { method: 'PUT', token, body: JSON.stringify({ status: 'offline' }) }).catch(() => {});
    }
    localStorage.removeItem('filo-token');
    setProfile(null);
    setPage('home');
    window.history.pushState({}, '', '/');
  }

  function startClass() {
    const room = randomRoomId();
    window.history.pushState({}, '', `/call/${room}`);
    setPage('call');
  }

  function joinClass(room) {
    window.history.pushState({}, '', `/call/${room}`);
    setPage('call');
  }

  if (page === 'admin') return <AdminPage onBack={() => { setPage('home'); window.history.pushState({}, '', '/'); }} />;
  if (page === 'auth') return <AuthPage mode={mode} role={role} onMode={setMode} onRole={setRole} onSuccess={(savedProfile) => {
    setProfile(savedProfile);
    if (returnToCall) {
      window.history.pushState({}, '', returnToCall);
      setReturnToCall('');
      setPage('call');
    } else {
      setPage('dashboard');
      window.history.pushState({}, '', '/');
    }
  }} onBack={() => { setReturnToCall(''); setPage('home'); window.history.pushState({}, '', '/'); }} />;
  if (page === 'call') {
    const roomId = window.location.pathname.match(/^\/call\/([a-zA-Z0-9_-]{3,80})\/?$/)?.[1];
    if (!roomId) return <Home onOpenAuth={openAuth} />;
    return profile && !checkingSession ? <Call key={roomId} roomId={roomId} /> : <div className="admin-loading">Preparing your class…</div>;
  }
  if (page === 'dashboard' && profile) return <Dashboard profile={profile} onLogout={logout} onStartClass={startClass} onJoinClass={joinClass} />;
  return <Home onOpenAuth={openAuth} />;
}

createRoot(document.getElementById('root')).render(<App />);
