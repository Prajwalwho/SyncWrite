import { useState, useEffect, useCallback } from 'react';
import { transformIndex } from '../ot/operations';

// Other people's cursor positions, as character indexes in OUR current text.
const useCursors = (documentId, socket, textareaRef, { subscribe, clientRef, status }) => {
    const [cursors, setCursors] = useState({});

    // Every edit (ours or theirs) moves the stored cursors with the text.
    useEffect(() => subscribe((op, source) => {
        if (source === 'reset') {
            setCursors({});
            return;
        }
        setCursors((prev) => {
            const next = {};
            for (const [id, index] of Object.entries(prev)) next[id] = transformIndex(index, op);
            return next;
        });
    }), [subscribe]);

    useEffect(() => {
        // The server sends positions in server text; ours may also contain
        // edits that are still on their way, so convert first.
        const handleCursorUpdate = ({ socketId, index }) => {
            const local = clientRef.current.localIndexFromServer(index);
            setCursors((prev) => ({ ...prev, [socketId]: local }));
        };

        // Forget cursors of people who left.
        const handlePresence = (list) => {
            const present = new Set(list.map((u) => u.socketId));
            setCursors((prev) => {
                const next = {};
                for (const [id, index] of Object.entries(prev)) if (present.has(id)) next[id] = index;
                return next;
            });
        };

        socket.on('cursor-update', handleCursorUpdate);
        socket.on('presence-update', handlePresence);
        return () => {
            socket.off('cursor-update', handleCursorUpdate);
            socket.off('presence-update', handlePresence);
        };
    }, [socket, clientRef]);

    // Share our cursor. Only when all our edits are saved, so the position
    // matches the server's text exactly.
    const emitCursor = useCallback(() => {
        const textarea = textareaRef.current;
        const client = clientRef.current;
        if (!textarea || !socket.connected || !client.ready || client.hasPending()) return;
        socket.emit('cursor-update', {
            documentId,
            index: textarea.selectionStart,
            revision: client.revision,
        });
    }, [documentId, socket, textareaRef, clientRef]);

    // After our typing is saved, tell others where our cursor ended up.
    useEffect(() => {
        if (status === 'saved') emitCursor();
    }, [status, emitCursor]);

    return { cursors, emitCursor };
};

export default useCursors;