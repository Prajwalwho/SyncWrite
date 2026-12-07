import React, { useState, useEffect, useRef } from 'react';
import { getDocument, updateDocument } from '../api/documentService';
import { socket } from '../api/socketService';
import useOperationalDocument from '../hooks/useOperationalDocument';
import usePresence from '../hooks/usePresence';
import useCursors from '../hooks/useCursors';
import { getCaretCoordinates } from '../utils/caretCoordinates';
import ShareModal from './ShareModal';
import Avatar from './Avatar';

const STATUS_TEXT = {
    loading: 'Connecting…',
    saving: 'Saving…',
    saved: 'Saved',
    offline: 'Offline — will sync when you’re back',
    view: 'View only',
};

const DocumentEditor = ({ documentId, onBack }) => {
    const [meta, setMeta] = useState(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(null);

    useEffect(() => {
        if (!documentId) return undefined;
        setLoading(true);
        setLoadError(null);
        socket.connect();

        getDocument(documentId)
            .then((doc) => setMeta(doc))
            .catch((err) => setLoadError(err.message))
            .finally(() => setLoading(false));

        return () => {
            socket.emit('leave-document', { documentId });
            socket.disconnect();
        };
    }, [documentId]);

    if (loading) {
        return (
            <div className="page-loader">
                <span className="spinner" aria-label="Loading document" />
            </div>
        );
    }

    if (loadError) {
        return (
            <div className="center-message">
                <h2>Can't open this document</h2>
                <p className="muted">{loadError}</p>
                <button className="btn" onClick={onBack}>Back to documents</button>
            </div>
        );
    }

    return <Editor key={documentId} meta={meta} onBack={onBack} documentId={documentId} />;
};

const Editor = ({ meta: initialMeta, onBack, documentId }) => {
    const textareaRef = useRef(null);
    const titleInputRef = useRef(null);
    const doc = useOperationalDocument(documentId, socket, textareaRef);
    const { otherUsers } = usePresence(documentId, socket);
    const { cursors, emitCursor } = useCursors(documentId, socket, textareaRef, doc);

    const [sharing, setSharing] = useState({
        owner: initialMeta.owner,
        members: initialMeta.members,
        linkAccess: initialMeta.linkAccess,
    });
    const [role, setRole] = useState(initialMeta.role);
    const [removedMessage, setRemovedMessage] = useState(null);
    const [markers, setMarkers] = useState([]);
    const [layoutTick, setLayoutTick] = useState(0); // re-measure markers on scroll/resize
    const [showShareModal, setShowShareModal] = useState(false);

    const canEdit = role === 'owner' || role === 'editor';
    const statusKey = canEdit ? doc.status : 'view';

    // ---- title: save 600ms after the user stops typing ------------------------
    const [title, setTitle] = useState(initialMeta.title);
    const titleTimerRef = useRef(null);
    const latestTitleRef = useRef(initialMeta.title);

    const saveTitle = (value) => {
        updateDocument(documentId, { title: value.trim() || 'Untitled document' })
            .catch((err) => console.error('Title save failed:', err.message));
    };

    const handleTitleChange = (value) => {
        if (!canEdit) return;
        setTitle(value);
        latestTitleRef.current = value;
        clearTimeout(titleTimerRef.current);
        titleTimerRef.current = setTimeout(() => {
            titleTimerRef.current = null;
            saveTitle(value);
        }, 600);
    };

    useEffect(() => () => {
        // leaving the page with an unsaved title: save it now
        if (titleTimerRef.current) {
            clearTimeout(titleTimerRef.current);
            saveTitle(latestTitleRef.current);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // keep the browser tab title in sync
    useEffect(() => {
        document.title = `${title.trim() || 'Untitled document'} — SyncWrite`;
        return () => {
            document.title = 'SyncWrite';
        };
    }, [title]);

    // ---- live updates from the server: title, role, access, deletion ---------
    useEffect(() => {
        const handleTitleUpdated = ({ documentId: id, title: newTitle }) => {
            if (id !== documentId) return;
            const typingTitle = document.activeElement === titleInputRef.current || titleTimerRef.current;
            if (typingTitle) return; // never overwrite what this user is typing
            setTitle(newTitle);
            latestTitleRef.current = newTitle;
        };
        const handleRoleUpdated = ({ documentId: id, role: newRole }) => {
            if (id === documentId) setRole(newRole);
        };
        const handleAccessRevoked = ({ documentId: id }) => {
            if (id === documentId) setRemovedMessage('The owner removed your access to this document.');
        };
        const handleDeleted = ({ documentId: id }) => {
            if (id === documentId) setRemovedMessage('This document was deleted by its owner.');
        };

        socket.on('title-updated', handleTitleUpdated);
        socket.on('role-updated', handleRoleUpdated);
        socket.on('access-revoked', handleAccessRevoked);
        socket.on('document-deleted', handleDeleted);
        return () => {
            socket.off('title-updated', handleTitleUpdated);
            socket.off('role-updated', handleRoleUpdated);
            socket.off('access-revoked', handleAccessRevoked);
            socket.off('document-deleted', handleDeleted);
        };
    }, [documentId]);

    // ---- remote cursor markers -------------------------------------------------
    useEffect(() => {
        const onResize = () => setLayoutTick((t) => t + 1);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    useEffect(() => {
        const textarea = textareaRef.current;
        if (!textarea) return undefined;

        const timeoutId = setTimeout(() => {
            const next = otherUsers
                .filter((u) => cursors[u.socketId] !== undefined)
                .map((u) => {
                    const { top, left } = getCaretCoordinates(textarea, cursors[u.socketId]);
                    return { ...u, top, left };
                })
                .filter((m) => m.top >= 0 && m.top <= textarea.clientHeight);
            setMarkers(next);
        }, 30);

        return () => clearTimeout(timeoutId);
    }, [doc.content, cursors, otherUsers, layoutTick]);

    if (removedMessage) {
        return (
            <div className="center-message">
                <h2>You can't open this document anymore</h2>
                <p className="muted">{removedMessage}</p>
                <button className="btn" onClick={onBack}>Back to documents</button>
            </div>
        );
    }

    const shownUsers = otherUsers.slice(0, 4);
    const extraUsers = otherUsers.length - shownUsers.length;

    return (
        <div className="editor-page">
            <header className="editor-topbar">
                <button type="button" className="icon-btn back-btn" onClick={onBack} aria-label="Back to documents">
                    ←
                </button>

                <input
                    ref={titleInputRef}
                    type="text"
                    value={title}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    readOnly={!canEdit}
                    placeholder="Untitled document"
                    className="title-input"
                    maxLength={200}
                    aria-label="Document title"
                />

                <span className={`status status-${statusKey}`} role="status">
                    <span className="status-dot" />
                    <span className="status-label">{STATUS_TEXT[statusKey]}</span>
                </span>

                <div className="topbar-right">
                    {shownUsers.length > 0 && (
                        <div className="presence-stack">
                            {shownUsers.map((u) => (
                                <Avatar key={u.socketId} name={u.name} color={u.color} size="sm" title={`${u.name} is here`} />
                            ))}
                            {extraUsers > 0 && <span className="avatar avatar-sm avatar-more">+{extraUsers}</span>}
                        </div>
                    )}
                    <button type="button" className="btn" onClick={() => setShowShareModal(true)}>
                        Share
                    </button>
                </div>
            </header>

            {doc.error && <div className="editor-alert">{doc.error}</div>}

            <main className="editor-main">
                <div className="paper">
                    <textarea
                        ref={textareaRef}
                        value={doc.content}
                        readOnly={!doc.loaded || !canEdit}
                        onChange={(e) => doc.handleContentChange(e.target.value)}
                        onKeyUp={emitCursor}
                        onClick={emitCursor}
                        onSelect={emitCursor}
                        onScroll={() => setLayoutTick((t) => t + 1)}
                        placeholder={!doc.loaded ? 'Loading document…' : canEdit ? 'Start writing…' : 'This document is empty.'}
                        className="content-textarea"
                        aria-label="Document text"
                    />
                    <div className="cursor-layer">
                        {markers.map((m) => (
                            <div
                                key={m.socketId}
                                className="remote-cursor"
                                style={{ top: m.top, left: m.left, backgroundColor: m.color }}
                            >
                                <span className="remote-cursor-label" style={{ backgroundColor: m.color }}>
                                    {m.name}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            </main>

            {showShareModal && (
                <ShareModal
                    documentId={documentId}
                    title={title}
                    sharing={sharing}
                    isOwner={role === 'owner'}
                    onChange={(updated) => setSharing(updated)}
                    onClose={() => setShowShareModal(false)}
                />
            )}
        </div>
    );
};

export default DocumentEditor;