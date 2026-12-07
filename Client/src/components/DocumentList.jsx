import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDocuments, createDocument, deleteDocument } from '../api/documentService';
import { useAuth } from '../context/AuthContext';
import { timeAgo } from '../utils/time';
import AppHeader from './AppHeader';

const ROLE_LABEL = { editor: 'Can edit', viewer: 'Can view' };

const DocIcon = () => (
  <svg className="doc-icon" viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M14 3v5h5 M9 13h6 M9 17h6"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const DocRow = ({ doc, onOpen, onDelete, shared }) => (
  <li className="doc-row">
    <button type="button" className="doc-open" onClick={() => onOpen(doc._id)}>
      <DocIcon />
      <span className="doc-text">
        <span className="doc-title">{doc.title}</span>
        <span className="doc-sub">
          {shared && `${doc.owner?.name || 'Unknown'} · ${ROLE_LABEL[doc.role] || ''} · `}
          Edited {timeAgo(doc.updatedAt)}
        </span>
      </span>
    </button>
    {onDelete && (
      <button
        type="button"
        className="doc-delete"
        onClick={() => onDelete(doc)}
        aria-label={`Delete ${doc.title}`}
      >
        Delete
      </button>
    )}
  </li>
);

const SkeletonRows = () => (
  <ul className="doc-list" aria-hidden="true">
    {[1, 2, 3].map((i) => (
      <li key={i} className="skeleton-row">
        <span className="skeleton skeleton-icon" />
        <span className="skeleton skeleton-text" />
      </li>
    ))}
  </ul>
);

const DocumentList = ({ onSelectDocument }) => {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const { user, logoutUser } = useAuth();
  const navigate = useNavigate();

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    getDocuments()
      .then((docs) => setDocuments(docs))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleNewDocument = async () => {
    setCreating(true);
    setError(null);
    try {
      const doc = await createDocument({ title: 'Untitled document' });
      onSelectDocument(doc._id);
    } catch (err) {
      setError(err.message);
      setCreating(false);
    }
  };

  const handleDelete = async (doc) => {
    if (!window.confirm(`Delete "${doc.title}"? This cannot be undone.`)) return;
    const previous = documents;
    setDocuments((list) => list.filter((d) => d._id !== doc._id));
    try {
      await deleteDocument(doc._id);
    } catch (err) {
      setDocuments(previous);
      setError(err.message);
    }
  };

  const handleCreateRealAccount = () => {
    if (!window.confirm('Your guest account and its documents will be deleted within 24 hours. Continue to sign up?')) return;
    logoutUser();
    navigate('/signup');
  };

  const search = query.trim().toLowerCase();
  const visible = search
    ? documents.filter((d) => d.title.toLowerCase().includes(search))
    : documents;
  const mine = visible.filter((d) => d.role === 'owner');
  const shared = visible.filter((d) => d.role !== 'owner');
  const firstName = user?.isGuest ? '' : (user?.name || '').split(' ')[0];

  return (
    <div className="page">
      <AppHeader />
      <main className="dashboard">
        {user?.isGuest && (
          <div className="banner banner-info" style={{ marginTop: 0, marginBottom: '24px' }}>
            <span>You’re using a guest account. It and its documents are deleted after 24 hours.</span>
            <button type="button" className="link-btn" onClick={handleCreateRealAccount}>
              Create a real account
            </button>
          </div>
        )}

        <div className="dashboard-top">
          <div>
            <h1>Your documents</h1>
            <p className="muted">
              {firstName ? `Hi ${firstName} — pick up where you left off.` : 'Pick up where you left off.'}
            </p>
          </div>
          <button className="btn" onClick={handleNewDocument} disabled={creating}>
            {creating ? 'Creating…' : '+ New document'}
          </button>
        </div>

        {documents.length > 3 && (
          <input
            type="search"
            className="search-input"
            placeholder="Search your documents"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search documents"
          />
        )}

        {error && (
          <div className="banner banner-error">
            <span>{error}</span>
            <button type="button" className="link-btn" onClick={load}>Try again</button>
          </div>
        )}

        <section className="doc-section">
          <h2>My documents</h2>
          {loading ? (
            <SkeletonRows />
          ) : mine.length ? (
            <ul className="doc-list">
              {mine.map((doc) => (
                <DocRow key={doc._id} doc={doc} onOpen={onSelectDocument} onDelete={handleDelete} />
              ))}
            </ul>
          ) : (
            <p className="empty-state">
              {search ? `No documents match “${query}”.` : 'No documents yet. Click “New document” to start writing.'}
            </p>
          )}
        </section>

        <section className="doc-section">
          <h2>Shared with me</h2>
          {loading ? (
            <SkeletonRows />
          ) : shared.length ? (
            <ul className="doc-list">
              {shared.map((doc) => (
                <DocRow key={doc._id} doc={doc} onOpen={onSelectDocument} shared />
              ))}
            </ul>
          ) : (
            <p className="empty-state">
              {search ? 'Nothing shared matches your search.' : 'When someone invites you to a document, it will show up here.'}
            </p>
          )}
        </section>
      </main>
    </div>
  );
};

export default DocumentList;