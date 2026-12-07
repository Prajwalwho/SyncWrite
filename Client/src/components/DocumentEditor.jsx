import React, { useState, useEffect, useRef } from 'react';
import { getDocument, updateDocument } from '../api/documentService';
import { socket } from '../api/socketService';
import useOperationalDocument from '../hooks/useOperationalDocument';
import usePresence from '../hooks/usePresence';
import useCursors from '../hooks/useCursors';
import { getCaretCoordinates } from '../utils/caretCoordinates';
import ShareModal from './ShareModal';

const STATUS_TEXT = {
    loading: 'Connecting…',
    saving: 'Saving…',
    saved: 'All changes saved',
    offline: 'Offline — your changes will sync when you reconnect',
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

    if (loading) return <div>Loading...</div>;

    if (loadError) {
        return (
            <div style={{ textAlign: 'center', marginTop: '80px' }}>
                <h2>Can't open this document</h2>
                <p style={{ color: '#666' }}>{loadError}</p>
                <button className="btn" onClick={onBack}>Back to documents</button>
            </div>
        );
    }

    return <Editor key={documentId} meta={meta} onBack={onBack} documentId={documentId} />;
};

const Editor = ({ meta, onBack, documentId }) => {
    const textareaRef = useRef(null);
    const titleInputRef = useRef(null);
    const doc = useOperationalDocument(documentId, socket, textareaRef);
    const { otherUsers } = usePresence(documentId, socket);
    const { cursors, emitCursor } = useCursors(documentId, socket, textareaRef, doc);

    const [markers, setMarkers] = useState([]);
    const [layoutTick, setLayoutTick] = useState(0); // re-measure markers on scroll/resize
    const [showShareModal, setShowShareModal] = useState(false);

    // ---- title: save 600ms after the user stops typing ------------------------
    const [title, setTitle] = useState(meta.title);
    const titleTimerRef = useRef(null);
    const latestTitleRef = useRef(meta.title);

    const saveTitle = (value) => {
        updateDocument(documentId, { title: value.trim() || 'Untitled document' })
            .catch((err) => console.error('Title save failed:', err.message));
    };

    const handleTitleChange = (value) => {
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

    // someone else renamed the document
    useEffect(() => {
        const handleTitleUpdated = ({ documentId: id, title: newTitle }) => {
            if (id !== documentId) return;
            const typingTitle = document.activeElement === titleInputRef.current || titleTimerRef.current;
            if (typingTitle) return; // never overwrite what this user is typing
            setTitle(newTitle);
            latestTitleRef.current = newTitle;
        };
        socket.on('title-updated', handleTitleUpdated);
        return () => socket.off('title-updated', handleTitleUpdated);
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

    return (
        <div className="document-editor">
            <div className="presence-bar" style={{ display: 'flex', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
                {otherUsers.map((u) => (
                    <span key={u.socketId} style={{
                        backgroundColor: u.color, color: '#fff', padding: '2px 8px',
                        borderRadius: '12px', fontSize: '12px',
                    }}>
                        {u.name}
                    </span>
                ))}
                <button className="btn" onClick={() => setShowShareModal(true)} style={{ marginLeft: 'auto' }}>
                    Share
                </button>
            </div>

            <input
                ref={titleInputRef}
                type="text"
                value={title}
                onChange={(e) => handleTitleChange(e.target.value)}
                placeholder="Untitled document"
                className="title-input"
                maxLength={200}
            />

            <div style={{ position: 'relative', flex: 1, display: 'flex' }}>
                <textarea
                    ref={textareaRef}
                    value={doc.content}
                    readOnly={!doc.loaded}
                    onChange={(e) => doc.handleContentChange(e.target.value)}
                    onKeyUp={emitCursor}
                    onClick={emitCursor}
                    onSelect={emitCursor}
                    onScroll={() => setLayoutTick((t) => t + 1)}
                    placeholder={doc.loaded ? 'Start writing…' : 'Loading document…'}
                    className="content-textarea"
                    style={{ width: '100%', flex: 1 }}
                />
                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, pointerEvents: 'none', overflow: 'hidden' }}>
                    {markers.map((m) => (
                        <div
                            key={m.socketId}
                            style={{
                                position: 'absolute',
                                top: m.top,
                                left: m.left,
                                width: '2px',
                                height: '1.2em',
                                backgroundColor: m.color,
                            }}
                        >
                            <span style={{
                                position: 'absolute',
                                top: '-1.4em',
                                left: 0,
                                backgroundColor: m.color,
                                color: '#fff',
                                fontSize: '10px',
                                padding: '1px 4px',
                                borderRadius: '4px',
                                whiteSpace: 'nowrap',
                            }}>
                                {m.name}
                            </span>
                        </div>
                    ))}
                </div>
            </div>

            <div className="editor-actions">
                <button className="btn btn-secondary" onClick={onBack}>Back</button>
                <span>{STATUS_TEXT[doc.status]}</span>
                {doc.error && <span style={{ color: 'var(--danger)' }}>{doc.error}</span>}
            </div>

            {showShareModal && (
                <ShareModal
                    documentId={documentId}
                    isPublic={meta.isPublic}
                    collaborators={meta.collaborators}
                    onClose={() => setShowShareModal(false)}
                />
            )}
        </div>
    );
};

export default DocumentEditor;