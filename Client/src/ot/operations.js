// SyncWrite — Operational Transform engine (plain text)
// -----------------------------------------------------------------------------
// An operation describes ONE change to the WHOLE document, as a list of steps
// that walk through the old text from start to end:
//
//    5        -> retain: keep the next 5 characters as they are
//   'abc'     -> insert: add the text "abc" here
//   -3        -> delete: remove the next 3 characters
//
// Example: doc "hello world", select "world" and type "X"
//   [6, 'X', -5]   -> keep "hello ", insert "X", delete "world"
//
// Because every operation walks over the entire document, we always know
//   baseLength   = length of the text the op must be applied to
//   targetLength = length of the text after applying it
// and we can refuse any op that doesn't fit the document (no silent corruption).
//
// The same file is used by the client and the server. Keep them identical.
// -----------------------------------------------------------------------------

export const isRetain = (c) => typeof c === 'number' && Number.isInteger(c) && c > 0;
export const isInsert = (c) => typeof c === 'string' && c.length > 0;
export const isDelete = (c) => typeof c === 'number' && Number.isInteger(c) && c < 0;

// ---- builders: always keep ops in a compact, canonical form -----------------

const pushRetain = (ops, n) => {
    if (n <= 0) return;
    const last = ops[ops.length - 1];
    if (isRetain(last)) ops[ops.length - 1] = last + n;
    else ops.push(n);
};

const pushInsert = (ops, str) => {
    if (!str) return;
    const last = ops[ops.length - 1];
    if (isInsert(last)) {
        ops[ops.length - 1] = last + str;
    } else if (isDelete(last)) {
        // canonical order: an insert always comes before a neighbouring delete
        const prev = ops[ops.length - 2];
        if (isInsert(prev)) ops[ops.length - 2] = prev + str;
        else ops.splice(ops.length - 1, 0, str);
    } else {
        ops.push(str);
    }
};

const pushDelete = (ops, n) => {
    if (n <= 0) return;
    const last = ops[ops.length - 1];
    if (isDelete(last)) ops[ops.length - 1] = last - n;
    else ops.push(-n);
};

// ---- basic info --------------------------------------------------------------

export const baseLength = (op) =>
    op.reduce((sum, c) => (isRetain(c) ? sum + c : isDelete(c) ? sum - c : sum), 0);

export const targetLength = (op) =>
    op.reduce((sum, c) => (isRetain(c) ? sum + c : isInsert(c) ? sum + c.length : sum), 0);

// An op that only retains (or is empty) changes nothing.
export const isNoop = (op) => op.every(isRetain);

// Structural check used by the server before trusting anything from a client.
export const isValidOp = (op, { maxInsertChars = 100000, maxComponents = 5000 } = {}) => {
    if (!Array.isArray(op) || op.length > maxComponents) return false;
    let inserted = 0;
    for (const c of op) {
        if (isInsert(c)) inserted += c.length;
        else if (!isRetain(c) && !isDelete(c)) return false;
    }
    return inserted <= maxInsertChars;
};

// ---- apply -------------------------------------------------------------------

export const apply = (doc, op) => {
    if (baseLength(op) !== doc.length) {
        throw new Error(`apply: op expects length ${baseLength(op)}, document has ${doc.length}`);
    }
    const parts = [];
    let index = 0;
    for (const c of op) {
        if (isRetain(c)) {
            parts.push(doc.slice(index, index + c));
            index += c;
        } else if (isInsert(c)) {
            parts.push(c);
        } else {
            index -= c; // c is negative: skip the deleted characters
        }
    }
    return parts.join('');
};

// ---- build an op from "text before" and "text after" a textarea change --------
// Handles typing, deleting, paste, and replacing a selection (delete + insert).

const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;
const isLowSurrogate = (code) => code >= 0xdc00 && code <= 0xdfff;

export const fromDiff = (oldStr, newStr) => {
    if (oldStr === newStr) return oldStr.length ? [oldStr.length] : [];
    let start = 0;
    const minLen = Math.min(oldStr.length, newStr.length);
    while (start < minLen && oldStr[start] === newStr[start]) start++;
    // never cut an emoji (surrogate pair) in half
    if (start > 0 && isHighSurrogate(oldStr.charCodeAt(start - 1))) start--;

    let endOld = oldStr.length;
    let endNew = newStr.length;
    while (endOld > start && endNew > start && oldStr[endOld - 1] === newStr[endNew - 1]) {
        endOld--;
        endNew--;
    }
    if (endOld < oldStr.length && isLowSurrogate(oldStr.charCodeAt(endOld))) {
        endOld++;
        endNew++;
    }

    const op = [];
    pushRetain(op, start);
    pushInsert(op, newStr.slice(start, endNew));
    pushDelete(op, endOld - start);
    pushRetain(op, oldStr.length - endOld);
    return op;
};

// ---- compose: merge "a then b" into one op ------------------------------------
// apply(apply(doc, a), b) === apply(doc, compose(a, b))
// Used on the client to merge edits typed while waiting for the server.

export const compose = (a, b) => {
    if (targetLength(a) !== baseLength(b)) {
        throw new Error('compose: first op output length must equal second op input length');
    }
    const result = [];
    let i1 = 0;
    let i2 = 0;
    let op1 = a[i1++];
    let op2 = b[i2++];

    while (op1 !== undefined || op2 !== undefined) {
        if (isDelete(op1)) {
            pushDelete(result, -op1);
            op1 = a[i1++];
            continue;
        }
        if (isInsert(op2)) {
            pushInsert(result, op2);
            op2 = b[i2++];
            continue;
        }
        if (op1 === undefined || op2 === undefined) {
            throw new Error('compose: operations do not line up');
        }

        if (isRetain(op1) && isRetain(op2)) {
            const n = Math.min(op1, op2);
            pushRetain(result, n);
            op1 = op1 === n ? a[i1++] : op1 - n;
            op2 = op2 === n ? b[i2++] : op2 - n;
        } else if (isInsert(op1) && isDelete(op2)) {
            const n = Math.min(op1.length, -op2);
            op1 = op1.length === n ? a[i1++] : op1.slice(n);
            op2 = -op2 === n ? b[i2++] : op2 + n;
        } else if (isInsert(op1) && isRetain(op2)) {
            const n = Math.min(op1.length, op2);
            pushInsert(result, op1.slice(0, n));
            op1 = op1.length === n ? a[i1++] : op1.slice(n);
            op2 = op2 === n ? b[i2++] : op2 - n;
        } else if (isRetain(op1) && isDelete(op2)) {
            const n = Math.min(op1, -op2);
            pushDelete(result, n);
            op1 = op1 === n ? a[i1++] : op1 - n;
            op2 = -op2 === n ? b[i2++] : op2 + n;
        } else {
            throw new Error('compose: invalid operation component');
        }
    }
    return result;
};

// ---- transform: the heart of OT ------------------------------------------------
// a and b were both made on the SAME document state. Returns [a2, b2] so that
//   apply(apply(doc, a), b2) === apply(apply(doc, b), a2)
// If both insert at the same place, a's text goes first. The client and the
// server always call transform(clientOp, serverOp), so everyone breaks ties
// the same way and all copies end up identical.

export const transform = (a, b) => {
    if (baseLength(a) !== baseLength(b)) {
        throw new Error('transform: both operations must start from the same document');
    }
    const a2 = [];
    const b2 = [];
    let i1 = 0;
    let i2 = 0;
    let op1 = a[i1++];
    let op2 = b[i2++];

    while (op1 !== undefined || op2 !== undefined) {
        if (isInsert(op1)) {
            pushInsert(a2, op1);
            pushRetain(b2, op1.length);
            op1 = a[i1++];
            continue;
        }
        if (isInsert(op2)) {
            pushRetain(a2, op2.length);
            pushInsert(b2, op2);
            op2 = b[i2++];
            continue;
        }
        if (op1 === undefined || op2 === undefined) {
            throw new Error('transform: operations do not line up');
        }

        const len1 = Math.abs(op1);
        const len2 = Math.abs(op2);
        const n = Math.min(len1, len2);

        if (isRetain(op1) && isRetain(op2)) {
            pushRetain(a2, n);
            pushRetain(b2, n);
        } else if (isDelete(op1) && isRetain(op2)) {
            pushDelete(a2, n);
        } else if (isRetain(op1) && isDelete(op2)) {
            pushDelete(b2, n);
        }
        // delete vs delete: both removed the same text, nothing left to do

        op1 = len1 === n ? a[i1++] : Math.sign(op1) * (len1 - n);
        op2 = len2 === n ? b[i2++] : Math.sign(op2) * (len2 - n);
    }
    return [a2, b2];
};

// ---- cursors -----------------------------------------------------------------
// Where does a cursor at `index` end up after `op` is applied?

export const transformIndex = (index, op) => {
    let newIndex = index;
    let remaining = index;
    for (const c of op) {
        if (remaining < 0) break;
        if (isRetain(c)) {
            remaining -= c;
        } else if (isInsert(c)) {
            newIndex += c.length;
        } else {
            newIndex -= Math.min(remaining, -c);
            remaining += c;
        }
    }
    return newIndex;
};