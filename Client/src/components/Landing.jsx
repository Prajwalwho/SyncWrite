import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Logo from './Logo';
import { demoLogin } from '../api/authService';
import { pingServer } from '../api/http';
import { useAuth } from '../context/AuthContext';

const FEATURES = [
  {
    title: 'Write together, live',
    text: 'Everyone sees each other’s words and cursors appear as they type — in well under a second.',
  },
  {
    title: 'Share in one click',
    text: 'Copy a link or invite people by email, and choose who can edit and who can only read.',
  },
  {
    title: 'Never lose a word',
    text: 'Saves on its own. If your internet drops, keep typing — everything syncs when you’re back.',
  },
];

const Landing = () => {
  const navigate = useNavigate();
  const { loginUser } = useAuth();
  const [starting, setStarting] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState('');

  // wake the server early, so the demo starts faster
  useEffect(() => {
    pingServer();
  }, []);

  const startDemo = async () => {
    setStarting(true);
    setError('');
    const slowTimer = setTimeout(() => setSlow(true), 4000);
    try {
      const data = await demoLogin();
      loginUser(data.user, data.token);
      navigate(`/document/${data.documentId}`);
    } catch (err) {
      setError(err.message);
      setStarting(false);
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
    }
  };

  return (
    <div className="landing">
      <header className="landing-nav">
        <Logo />
        <nav className="landing-links">
          <Link to="/login" className="nav-link">Log in</Link>
          <Link to="/signup" className="btn">Get started</Link>
        </nav>
      </header>

      <main>
        <section className="landing-hero">
          <h1>Write together, in real time.</h1>
          <p className="lead">
            SyncWrite is a simple shared document. Invite someone, start typing,
            and watch each other’s words appear instantly.
          </p>
          <div className="hero-actions">
            <button type="button" className="btn btn-lg" onClick={startDemo} disabled={starting}>
              {starting ? 'Starting demo…' : 'Try it now — no sign-up'}
            </button>
            <Link to="/signup" className="btn btn-secondary btn-lg">Create a free account</Link>
          </div>
          <p className="hint">
            {slow
              ? 'The server is waking up after being idle. The first start can take up to a minute.'
              : 'The demo opens a ready-made document. Open it in two tabs to see live editing.'}
          </p>
          {error && <p className="form-error">{error}</p>}

          {/* a small picture of two people writing together */}
          <div className="preview-card" aria-hidden="true">
            <div className="preview-title">Weekend trip plan</div>
            <p className="preview-line">
              Leave Friday evening, reach by 9 pm.
              <span className="preview-cursor" style={{ '--c': '#2a9d8f' }}>
                <span className="preview-label">Aisha</span>
              </span>
            </p>
            <p className="preview-line">
              Saturday: lake in the morning, market after
              <span className="preview-cursor" style={{ '--c': '#e76f51' }}>
                <span className="preview-label">Rahul</span>
              </span>
            </p>
            <p className="preview-line preview-faint">Sunday: slow breakfast, drive back.</p>
          </div>
        </section>

        <section className="landing-features">
          {FEATURES.map((f) => (
            <div key={f.title} className="feature">
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </div>
          ))}
        </section>

        <section className="landing-tech">
          <h2>Under the hood</h2>
          <p>
            Every keystroke goes through a custom Operational Transformation engine
            written from scratch — the same idea behind Google Docs. It is tested with
            thousands of simulated edits from several people at once, slow networks
            and dropped connections, so everyone always ends up with the same text.
          </p>
        </section>
      </main>

      <footer className="landing-footer">
        <span>© {new Date().getFullYear()} SyncWrite</span>
        <a href="https://github.com/Prajwalwho/SyncWrite" target="_blank" rel="noreferrer">GitHub</a>
      </footer>
    </div>
  );
};

export default Landing;