import { describe, it, expect } from 'vitest';
import {
    apply, compose, transform, transformIndex, fromDiff,
    baseLength, targetLength, isValidOp, isNoop,
} from './operations.js';

// ---- small seeded random generator so fuzz failures can be reproduced --------
const makeRandom = (seed) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
};
const randomText = (rnd, max) => {
    const chars = 'abcdefgh XY\n😀';
    let s = '';
    const n = Math.floor(rnd() * max);
    for (let i = 0; i < n; i++) s += chars[Math.floor(rnd() * 10)]; // skip emoji half
    return s;
};
// random edit of `doc`: built from a random "after" text, like a real textarea
const randomOp = (rnd, doc) => {
    let after = doc;
    const edits = 1 + Math.floor(rnd() * 3);
    for (let e = 0; e < edits; e++) {
        const pos = Math.floor(rnd() * (after.length + 1));
        const del = Math.floor(rnd() * Math.min(5, after.length - pos + 1));
        after = after.slice(0, pos) + randomText(rnd, 4) + after.slice(pos + del);
    }
    return fromDiff(doc, after);
};

describe('apply', () => {
    it('inserts, deletes and retains', () => {
        expect(apply('hello world', [5, ',', 6])).toBe('hello, world');
        expect(apply('hello world', [5, -6])).toBe('hello');
        expect(apply('hello world', [6, 'X', -5])).toBe('hello X');
    });

    it('refuses an op made for a different document length', () => {
        expect(() => apply('hello', [10, 'x'])).toThrow();
    });
});

describe('fromDiff', () => {
    it('handles typing, deleting and replacing a selection', () => {
        const cases = [
            ['hello', 'hellxo'],
            ['hello', 'hllo'],
            ['hello world', 'hello X'], // select "world", type X (was broken before)
            ['', 'abc'],
            ['abc', ''],
            ['aaa', 'aaaa'],
            ['hi 😀', 'hi 😃'],
        ];
        for (const [before, after] of cases) {
            const op = fromDiff(before, after);
            expect(baseLength(op)).toBe(before.length);
            expect(apply(before, op)).toBe(after);
        }
    });

    it('returns a no-op when nothing changed', () => {
        expect(fromDiff('same', 'same')).toEqual([4]);
        expect(fromDiff('', '')).toEqual([]);
        expect(isNoop(fromDiff('same', 'same'))).toBe(true);
        expect(isNoop([2, 'x', 2])).toBe(false);
    });
});

describe('transform — cases that used to break', () => {
    const converge = (doc, a, b) => {
        const [a2, b2] = transform(a, b);
        return [apply(apply(doc, a), b2), apply(apply(doc, b), a2)];
    };

    it('two users delete the same character (used to crash the server)', () => {
        const [x, y] = converge('hello', [4, -1], [4, -1]);
        expect(x).toBe('hell');
        expect(y).toBe('hell');
    });

    it('a big delete that contains a smaller delete', () => {
        const [x, y] = converge('abcdefghijklmn', [3, -10, 1], [5, -2, 7]);
        expect(x).toBe(y);
        expect(x).toBe('abcn');
    });

    it('two deletes that partly overlap', () => {
        const [x, y] = converge('abcdefghijkl', [5, -5, 2], [2, -6, 4]);
        expect(x).toBe(y);
        expect(x).toBe('abkl');
    });

    it('someone types inside text another person is deleting', () => {
        const [x, y] = converge('abcdef', [1, -3, 2], [2, 'X', 4]);
        expect(x).toBe(y);
        expect(x).toBe('aXef'); // the deleted text goes, the new "X" survives
    });

    it('both insert at the same spot: first argument always goes first', () => {
        const [x, y] = converge('ab', [1, 'A', 1], [1, 'B', 1]);
        expect(x).toBe('aABb');
        expect(y).toBe('aABb');
    });
});

describe('transformIndex (cursor positions)', () => {
    it('moves a cursor after text inserted before it', () => {
        expect(transformIndex(5, [2, 'XYZ', 8])).toBe(8);
    });
    it('does not move a cursor when text is inserted after it', () => {
        expect(transformIndex(1, [2, 'XYZ', 8])).toBe(1);
    });
    it('pulls a cursor back when text before it is deleted', () => {
        expect(transformIndex(6, [1, -3, 6])).toBe(3);
    });
    it('puts a cursor inside deleted text at the start of the deletion', () => {
        expect(transformIndex(3, [1, -4, 5])).toBe(1);
    });
});

describe('isValidOp (server-side safety check)', () => {
    it('accepts real ops and rejects junk', () => {
        expect(isValidOp([3, 'a', -2])).toBe(true);
        expect(isValidOp([])).toBe(true);
        expect(isValidOp('hello')).toBe(false);
        expect(isValidOp([0])).toBe(false);
        expect(isValidOp([1.5])).toBe(false);
        expect(isValidOp([''])).toBe(false);
        expect(isValidOp([{ type: 'insert' }])).toBe(false);
        expect(isValidOp(['x'.repeat(200001)])).toBe(false);
    });
});

describe('fuzz: thousands of random concurrent edits', () => {
    it('transform always converges', () => {
        const rnd = makeRandom(42);
        for (let i = 0; i < 5000; i++) {
            const doc = randomText(rnd, 30);
            const a = randomOp(rnd, doc);
            const b = randomOp(rnd, doc);
            const [a2, b2] = transform(a, b);
            expect(apply(apply(doc, a), b2)).toBe(apply(apply(doc, b), a2));
        }
    });

    it('compose gives the same result as applying one after another', () => {
        const rnd = makeRandom(7);
        for (let i = 0; i < 5000; i++) {
            const doc = randomText(rnd, 30);
            const a = randomOp(rnd, doc);
            const mid = apply(doc, a);
            const b = randomOp(rnd, mid);
            const ab = compose(a, b);
            expect(baseLength(ab)).toBe(doc.length);
            expect(targetLength(ab)).toBe(apply(mid, b).length);
            expect(apply(doc, ab)).toBe(apply(mid, b));
        }
    });

    it('a client with several unsent edits stays in sync with the server', () => {
        // simulate: client composes edits while one is in flight, server has
        // other users' edits; both sides must end with the same text
        const rnd = makeRandom(99);
        for (let i = 0; i < 2000; i++) {
            const doc = randomText(rnd, 30);
            const mine1 = randomOp(rnd, doc);
            const mine2 = randomOp(rnd, apply(doc, mine1));
            const mine = compose(mine1, mine2);
            const theirs = randomOp(rnd, doc);

            const [mineOnServer] = transform(mine, theirs);
            const serverText = apply(apply(doc, theirs), mineOnServer);

            const [, theirsOnClient] = transform(mine, theirs);
            const clientText = apply(apply(doc, mine), theirsOnClient);

            expect(clientText).toBe(serverText);
        }
    });
});