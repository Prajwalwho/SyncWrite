import React, { useState, useEffect, useRef } from 'react';
import { updateSharing } from '../api/documentService';
import { useAuth } from '../context/AuthContext';

const ROLE_LABEL = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' };

const LINK_OPTIONS = [
  { value: 'none', label: 'Restricted', hint: 'Only the people listed above can open this document.' },
  { value: 'viewer', label: 'Anyone with the link can view', hint: 'Anyone with the link can read it after logging in.' },
  { value: 'editor', label: 'Anyone with the link can edit', hint: 'Anyone with the link can write in it after logging in.' },
];

const AVATAR_COLORS = ['#2C4A7C', '#2a9d8f', '#8338ec', '#e76f51', '#457b9d', '#6a994e'];
const colorFor = (text = '') =>
  AVATAR_COLORS[[...text].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % AVATAR_COLORS.length];

const Avatar = ({ name }) => (
  <span className="avatar" style={{ backgroundColor: colorFor(name) }}>
    {(name || '?').trim().charAt(0).toUpperCase()}
  </span>
);

const ShareModal = ({ documentId, title, sharing, isOwner, onChange, onClose }) => {
  const { user } = useAuth();
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('editor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const emailRef = useRef(null);

  const shareLink = `${window.location.origin}/document/${documentId}`;
  const linkOption = LINK_OPTIONS.find((o) => o.value === sharing.linkAccess) || LINK_OPTIONS[0];
  const members = sharing.members || [];

  // Esc closes the window; owners start typing an email right away
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (isOwner) emailRef.current?.focus();
  }, [isOwner]);

  const run = async (payload, successMessage) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await updateSharing(documentId, payload);
      onChange(updated);
      if (successMessage) setNotice(successMessage);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e) => {
    e.preventDefault();
    const value = email.trim();
    if (!value) return;
    const ok = await run(
      { invite: { email: value, role: inviteRole } },
      `${value} can now ${inviteRole === 'editor' ? 'edit' : 'view'} this document.`
    );
    if (ok) setEmail('');
  };

  const handleRoleChange = (member, value) => {
    if (value === 'remove') {
      if (!window.confirm(`Remove ${member.name}'s access to this document?`)) return;
      run({ removeMember: member._id }, `${member.name} no longer has access.`);
    } else {
      run({ updateMember: { userId: member._id, role: value } });
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
    } catch {
      // older browsers: copy through a hidden input
      const input = document.createElement('input');
      input.value = shareLink;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <div className="modal-header">
          <h2 id="share-title">Share “{title || 'Untitled document'}”</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>

        {isOwner && (
          <form className="invite-row" onSubmit={handleInvite}>
            <input
              ref={emailRef}
              type="email"
              placeholder="Add people by email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} aria-label="Role">
              <option value="editor">Can edit</option>
              <option value="viewer">Can view</option>
            </select>
            <button type="submit" className="btn" disabled={busy || !email.trim()}>
              Invite
            </button>
          </form>
        )}

        {error && <div className="form-error">{error}</div>}
        {notice && <div className="form-notice">{notice}</div>}

        <div className="share-section">
          <h3>People with access</h3>
          <ul className="people-list">
            {sharing.owner && (
              <li className="person">
                <Avatar name={sharing.owner.name} />
                <div className="person-info">
                  <span className="person-name">
                    {sharing.owner.name}
                    {sharing.owner._id === user?._id ? ' (you)' : ''}
                  </span>
                  <span className="person-email">{sharing.owner.email}</span>
                </div>
                <span className="role-text">Owner</span>
              </li>
            )}
            {members.map((m) => (
              <li key={m._id} className="person">
                <Avatar name={m.name} />
                <div className="person-info">
                  <span className="person-name">
                    {m.name}
                    {m._id === user?._id ? ' (you)' : ''}
                  </span>
                  <span className="person-email">{m.email}</span>
                </div>
                {isOwner ? (
                  <select
                    className="role-select"
                    value={m.role}
                    disabled={busy}
                    onChange={(e) => handleRoleChange(m, e.target.value)}
                    aria-label={`Access for ${m.name}`}
                  >
                    <option value="editor">Can edit</option>
                    <option value="viewer">Can view</option>
                    <option value="remove">Remove access</option>
                  </select>
                ) : (
                  <span className="role-text">{ROLE_LABEL[m.role]}</span>
                )}
              </li>
            ))}
          </ul>
          {members.length === 0 && (
            <p className="hint">
              {isOwner ? 'Only you can open this document right now.' : 'No one else has been invited.'}
            </p>
          )}
        </div>

        <div className="share-section">
          <h3>General access</h3>
          {isOwner ? (
            <select
              className="link-select"
              value={sharing.linkAccess}
              disabled={busy}
              onChange={(e) => run({ linkAccess: e.target.value })}
              aria-label="Who can open this with the link"
            >
              {LINK_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          ) : (
            <p className="link-label">{linkOption.label}</p>
          )}
          <p className="hint">{linkOption.hint}</p>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn copy-btn" onClick={handleCopy}>
            {copied ? 'Link copied ✓' : 'Copy link'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export default ShareModal;