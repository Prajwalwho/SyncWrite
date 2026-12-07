import { useState, useEffect, useRef, useLayoutEffect, useCallback } from 'react';
import { SyncClient } from '../ot/syncClient';
import { transformIndex } from '../ot/operations';

// Connects one textarea to the live document on the server.
// status: 'loading' | 'saving' | 'saved' | 'offline'
const useOperationalDocument = (documentId, socket, textareaRef) => {
    const [content, setContent] = useState('');
    const [loaded, setLoaded] = useState(false);
    const [connected, setConnected] = useState(socket.connected);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState(null);

    const listenersRef = useRef(new Set()); // other hooks (cursors) that want every applied op
    const selectionRef = useRef(null);      // our own caret, to restore after remote edits
    const clientRef = useRef(null);
    if (!clientRef.current) {
        clientRef.current = new SyncClient({
            send: (message) => socket.emit('submit-operation', { documentId, ...message }),
        });
    }

    const notify = (op, source) => {
        listenersRef.current.forEach((listener) => listener(op, source));
    };

    const syncState = () => {
        const client = clientRef.current;
        setContent(client.content);
        setPending(client.hasPending());
    };

    // When someone else edits, keep our own caret on the same character.
    const applyRemote = (op) => {
        const textarea = textareaRef.current;
        if (textarea && document.activeElement === textarea) {
            const base = selectionRef.current || {
                start: textarea.selectionStart,
                end: textarea.selectionEnd,
                direction: textarea.selectionDirection,
            };
            selectionRef.current = {
                start: transformIndex(base.start, op),
                end: transformIndex(base.end, op),
                direction: base.direction,
            };
        }
        notify(op, 'remote');
    };

    useLayoutEffect(() => {
        const selection = selectionRef.current;
        const textarea = textareaRef.current;
        if (selection && textarea) {
            textarea.setSelectionRange(selection.start, selection.end, selection.direction);
        }
        selectionRef.current = null;
    }, [content, textareaRef]);

    useEffect(() => {
        const client = clientRef.current;

        const join = (revision) => socket.emit('join-document', { documentId, revision });

        const handleConnect = () => {
            setConnected(true);
            setError(null);
            join(client.revision); // null on first load, last known revision after a reconnect
        };

        const handleDisconnect = () => {
            setConnected(false);
            client.disconnected();
        };

        const handleState = (message) => {
            if (message.documentId !== documentId) return;
            const { lostChanges } = client.receiveState(message);
            if (lostChanges) {
                setError('Some of your latest changes could not be synced and were undone.');
            }
            notify(null, 'reset');
            setLoaded(true);
            syncState();
        };

        const handleCatchUp = (message) => {
            if (message.documentId !== documentId) return;
            const applied = client.receiveCatchUp(message);
            applied.forEach(applyRemote);
            setLoaded(true);
            syncState();
        };

        const handleAck = (message) => {
            client.receiveAck(message);
            syncState();
        };

        const handleOperation = (message) => {
            const op = client.receiveOperation(message);
            if (op) applyRemote(op);
            syncState();
        };

        const handleOperationError = (message) => {
            console.warn('Operation rejected:', message);
            join(null); // fetch a fresh copy of the document
        };

        const handleDocumentError = ({ message }) => setError(message);

        const handleConnectError = (err) => {
            const authProblem = /token|Authentication|User no longer exists/i.test(err.message || '');
            setError(authProblem
                ? 'Your session has expired. Please log out and log in again.'
                : 'Cannot reach the server. Retrying…');
        };

        socket.on('connect', handleConnect);
        socket.on('disconnect', handleDisconnect);
        socket.on('connect_error', handleConnectError);
        socket.on('document-state', handleState);
        socket.on('document-catchup', handleCatchUp);
        socket.on('operation-ack', handleAck);
        socket.on('document-operation', handleOperation);
        socket.on('operation-error', handleOperationError);
        socket.on('document-error', handleDocumentError);

        if (socket.connected) handleConnect();

        return () => {
            socket.off('connect', handleConnect);
            socket.off('disconnect', handleDisconnect);
            socket.off('connect_error', handleConnectError);
            socket.off('document-state', handleState);
            socket.off('document-catchup', handleCatchUp);
            socket.off('operation-ack', handleAck);
            socket.off('document-operation', handleOperation);
            socket.off('operation-error', handleOperationError);
            socket.off('document-error', handleDocumentError);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [socket, documentId]);

    // Warn before closing the tab while changes are still unsaved.
    useEffect(() => {
        if (!pending) return;
        const warn = (e) => {
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [pending]);

    const handleContentChange = useCallback((newContent) => {
        const op = clientRef.current.localChange(newContent);
        if (op) notify(op, 'local');
        syncState();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Lets other hooks listen to every op applied to the text.
    const subscribe = useCallback((listener) => {
        listenersRef.current.add(listener);
        return () => listenersRef.current.delete(listener);
    }, []);

    let status = 'saved';
    if (!loaded) status = 'loading';
    else if (!connected) status = 'offline';
    else if (pending) status = 'saving';

    return { content, status, loaded, error, handleContentChange, subscribe, clientRef };
};

export default useOperationalDocument;