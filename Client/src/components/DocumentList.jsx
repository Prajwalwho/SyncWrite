import React, { useState, useEffect, useCallback } from 'react';
import { getDocuments, createDocument, deleteDocument } from '../api/documentService';
import { useAuth } from '../context/AuthContext';

const ROLE_LABEL = { editor: 'Can edit', viewer: 'Can view' };

const formatDate = (value) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const DocRow = ({ doc, onOpen, onDelete, shared }) => (
  <div className="doc-row">
    <button type="button" className="doc-meta" onClick={() => onOpen(doc._id)}>
      <span>{doc.title}</span>
      <small>
        {shared && `${doc.owner?.name || 'Unknown'} · ${ROLE_LABEL[doc.role] || ''} · `}
        Updated {formatDate(doc.updatedAt)}
      </small>
    </button>
    {onDelete && (
      <button type="button" className="doc-delete" onClick={() => onDelete(doc)}>
        Delete
      </button>
    )}
  </div>
);

const DocumentList = ({ onSelectDocument }) => {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const { user, logoutUser } = useAuth();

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

  const mine = documents.filter((d) => d.role === 'owner');
  const shared = documents.filter((d) => d.role !== 'owner');

  return (
    <div className="document-list">
      <div className="list-header">
        <span className="muted">Logged in as {user?.name}</span>
        <button className="btn btn-secondary" onClick={logoutUser}>Log out</button>
      </div>

      <button className="btn" onClick={handleNewDocument} disabled={creating}>
        {creating ? 'Creating…' : 'New document'}
      </button>

      {error && (
        <div className="banner banner-error">
          <span>{error}</span>
          <button type="button" className="link-btn" onClick={load}>Try again</button>
        </div>
      )}

      {loading ? (
        <p className="muted" style={{ marginTop: '24px' }}>Loading your documents…</p>
      ) : (
        <>
          <section className="doc-section">
            <h2>My documents</h2>
            {mine.length ? (
              mine.map((doc) => (
                <DocRow key={doc._id} doc={doc} onOpen={onSelectDocument} onDelete={handleDelete} />
              ))
            ) : (
              <p className="empty-state">No documents yet. Click “New document” to start writing.</p>
            )}
          </section>

          <section className="doc-section">
            <h2>Shared with me</h2>
            {shared.length ? (
              shared.map((doc) => (
                <DocRow key={doc._id} doc={doc} onOpen={onSelectDocument} shared />
              ))
            ) : (
              <p className="empty-state">When someone invites you to a document, it will show up here.</p>
            )}
          </section>
        </>
      )}
    </div>
  );
};

export default DocumentList;