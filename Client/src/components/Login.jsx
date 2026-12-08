import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { login, signup } from '../api/authService';
import { pingServer } from '../api/http';
import { useAuth } from '../context/AuthContext';
import Logo from './Logo';

const GMAIL_PATTERN = /^[a-z0-9.+]+@gmail\.com$/;

// One page for both log in (/login) and sign up (/signup)
const Login = ({ mode = 'login', notice, from }) => {
  const isSignup = mode === 'signup';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const { loginUser } = useAuth();

  // wake the server while the user is still typing
  useEffect(() => {
    pingServer();
  }, []);

  useEffect(() => {
    setError('');
    setEmailError('');
  }, [mode]);

  const handleEmailChange = (value) => {
    setEmail(value);
    if (emailError) setEmailError(''); // hide the red message once they edit the email
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const cleanEmail = email.trim().toLowerCase();
    if (isSignup && !GMAIL_PATTERN.test(cleanEmail)) {
      setEmailError('Only Gmail addresses (@gmail.com) are accepted.');
      return;
    }

    setLoading(true);
    const slowTimer = setTimeout(() => setSlow(true), 4000);
    try {
      const data = isSignup
        ? await signup({ email: cleanEmail, password, name })
        : await login({ email: cleanEmail, password });
      loginUser(data.user, data.token);
    } catch (err) {
      setError(err.message);
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <Logo />
        <h1>{isSignup ? 'Create your account' : 'Welcome back'}</h1>
        {!isSignup && <p className="muted">Log in to see your documents.</p>}

        {notice && <div className="banner banner-info">{notice}</div>}

        <form className="auth-form" onSubmit={handleSubmit} noValidate={false}>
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
              onChange={(e) => handleEmailChange(e.target.value)}
              autoComplete="email"
              aria-invalid={emailError ? 'true' : 'false'}
              style={emailError ? { borderColor: 'var(--danger)' } : undefined}
              required
            />
            {emailError && (
              <small className="field-hint" style={{ color: 'var(--danger)' }}>
                {emailError}
              </small>
            )}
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