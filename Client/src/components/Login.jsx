import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { login, signup, demoLogin } from '../api/authService';
import { pingServer } from '../api/http';
import { useAuth } from '../context/AuthContext';
import Logo from './Logo';

// One page for both log in (/login) and sign up (/signup)
const Login = ({ mode = 'login', notice, from }) => {
  const isSignup = mode === 'signup';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const { loginUser } = useAuth();

  // wake the server while the user is still typing
  useEffect(() => {
    pingServer();
  }, []);

  useEffect(() => {
    setError('');
  }, [mode]);

  // shared by the form and the guest button
  const run = async (action) => {
    setError('');
    setLoading(true);
    const slowTimer = setTimeout(() => setSlow(true), 4000);
    try {
      const data = await action();
      loginUser(data.user, data.token); // the router then sends the user where they wanted to go
    } catch (err) {
      setError(err.message);
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    run(() => (isSignup ? signup({ email, password, name }) : login({ email, password })));
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <Logo />
        <h1>{isSignup ? 'Create your account' : 'Welcome back'}</h1>
        <p className="muted">
          {isSignup ? 'It’s free and takes a few seconds.' : 'Log in to see your documents.'}
        </p>

        {notice && <div className="banner banner-info">{notice}</div>}

        <form className="auth-form" onSubmit={handleSubmit}>
          {isSignup && (
            <label className="field">
              <span>Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                required
              />
            </label>
          )}
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={isSignup ? 'new-password' : 'current-password'}
              minLength={8}
              required
            />
            {isSignup && <small className="field-hint">At least 8 characters</small>}
          </label>

          {error && <div className="form-error">{error}</div>}

          <button type="submit" className="btn btn-lg btn-block" disabled={loading}>
            {loading ? 'Please wait…' : isSignup ? 'Create account' : 'Log in'}
          </button>

          {slow && (
            <p className="hint">
              The server is waking up after being idle. The first request can take up to a minute.
            </p>
          )}
        </form>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', margin: '20px 0', color: 'var(--ink-faint)', fontSize: '13px' }}>
          <span style={{ flex: 1, height: '1px', background: 'var(--border)' }} />
          or
          <span style={{ flex: 1, height: '1px', background: 'var(--border)' }} />
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-block"
          onClick={() => run(demoLogin)}
          disabled={loading}
        >
          Continue as a guest
        </button>
        <p className="hint" style={{ textAlign: 'center' }}>
          No sign-up needed. Guest accounts are deleted after 24 hours.
        </p>

        <p className="auth-switch">
          {isSignup ? 'Already have an account?' : 'New to SyncWrite?'}{' '}
          <Link to={isSignup ? '/login' : '/signup'} state={from ? { from } : undefined}>
            {isSignup ? 'Log in' : 'Create an account'}
          </Link>
        </p>
      </div>
      <Link to="/" className="auth-back">← Back to home</Link>
    </div>
  );
};

export default Login;