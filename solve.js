// Fast drop-in for makefun-diff 1.0.0: the same patch, byte for byte, in far less CPU time.
//
// The rule, as the house baseline's index.js states it in its header: a text is cut after every "\n"
// (the only separator; a "\r" is part of its line) and a last line with no "\n" is a line too; two
// lines are equal only when they are the same code units, newline or its absence included. The edit
// script keeps the common prefix, then the common suffix of what is left; between them Myers's greedy
// search runs from the first lines, keeping on each diagonal the path reaching furthest into the old
// text, taking the deletion when a deletion and an insertion reach the same point, never moving past
// either text's end, pruning no edge diagonal, and following every run of lines equal in both as far
// as it goes; the first path to reach both ends is the script. The patch is the header line
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then per hunk "@ os ol ns nl" and one
// line per covered line ("=" kept, "-" deleted, "+" inserted); each change run lists deletions before
// insertions, shows up to 3 kept lines before and after, and runs at most 6 kept lines apart share a
// hunk; a line with no trailing newline is written with one plus a following "%" line; identical texts
// are the header line alone.
//
// How this stays fast while answering exactly the same: every distinct line is interned once to a
// small integer id (two lines share an id only when they are the same code units, newline included,
// so id equality is line equality), and the whole search runs on Int32Arrays. The forward search
// keeps, for each edit count d, one small Int32Array V of the furthest old-text position each
// diagonal's path of d edits reaches after its snake; the trace of those arrays is kept so the exact
// path the greedy search found can be walked back out of it, re-deciding each step's move with the
// same tie-break the forward pass used. No path objects are ever allocated: the baseline's cost is
// dominated by one object per (d, k) pair plus one per snake, this one spends a few integer ops per
// pair over small typed arrays. The patch is then built from the runs exactly as the reference
// builds it, and the answer is one JSON string.

/** The op of a kept, a deleted and an inserted line, as runs carry them. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/**
 * Both texts' lines, interned to integer ids. A line is its code units with its "\n" (a middle line)
 * or without it (a bare last line): a middle line and a bare line never share an id even when their
 * text before the newline is the same, because their code units differ. `texts[id]` is the line's
 * text without its newline, `hasNL[id]` whether it carried one.
 */
function tokenizePair(oldText, newText) {
  const oldParts = oldText.split('\n');
  const newParts = newText.split('\n');
  const ids = new Map();
  const texts = [];
  const hasNL = [];
  let next = 0;
  const a = new Int32Array(oldParts.length);
  let an = 0;
  for (let i = 0; i < oldParts.length - 1; i++) {
    const s = oldParts[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = next++;
      ids.set(s, id);
      texts[id] = s;
      hasNL[id] = 1;
    }
    a[an++] = id;
  }
  const b = new Int32Array(newParts.length);
  let bn = 0;
  for (let i = 0; i < newParts.length - 1; i++) {
    const s = newParts[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = next++;
      ids.set(s, id);
      texts[id] = s;
      hasNL[id] = 1;
    }
    b[bn++] = id;
  }
  // The bare last lines, if either text has one: one shared id when they are the same line, else
  // one fresh id each, always fresh against the middle lines' ids.
  const oldBare = oldParts[oldParts.length - 1];
  const newBare = newParts[newParts.length - 1];
  if (oldBare !== '' && oldBare === newBare) {
    const id = next++;
    texts[id] = oldBare;
    hasNL[id] = 0;
    a[an++] = id;
    b[bn++] = id;
  } else {
    if (oldBare !== '') {
      const id = next++;
      texts[id] = oldBare;
      hasNL[id] = 0;
      a[an++] = id;
    }
    if (newBare !== '') {
      const id = next++;
      texts[id] = newBare;
      hasNL[id] = 0;
      b[bn++] = id;
    }
  }
  return { a: a.subarray(0, an), b: b.subarray(0, bn), texts, hasNL };
}

/**
 * The runs of the edit script of a into b: [[kind, count], ...] in order, adjacent runs of one
 * kind merged. This is the reference's greedy search, re-run on integer ids: for d = 0, 1, 2, ...
 * and each diagonal k = x - y from -d to d in steps of 2, the furthest point a path of d edits
 * reaches on k is one old line past the furthest (d-1)-point on k - 1 (a deletion) or one new line
 * past the furthest (d-1)-point on k + 1 (an insertion), whichever lies further into the old text,
 * the deletion when both reach the same point; a move past the end of either text is no candidate,
 * and no edge diagonal is pruned. From that point the path follows every line equal in both as far
 * as it goes. The first path to reach both ends is the script.
 *
 * The forward pass stores one Int32Array per d (trace[d][k + d] is x+1, the old lines consumed
 * after the snake, with 0 meaning no path reached that diagonal, so a fresh array needs no fill);
 * the backtrack walks the found path back out of the trace, re-deciding each step's move with the
 * same tie-break, so the runs it returns are the forward search's own path.
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  const trace = [];
  let v0 = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) {
    x++;
    y++;
  }
  v0[0] = x;
  trace.push(v0);
  if (x >= n && y >= m) return x > 0 ? [[KEEP, x]] : [];
  const maxEdit = n + m;
  let dEnd = -1;
  let kEnd = 0;
  outer: for (let d = 1; d <= maxEdit; d++) {
    const prev = trace[d - 1];
    const cur = new Int32Array(2 * d + 1);
    cur.fill(-1);
    for (let k = -d; k <= d; k += 2) {
      const xDown = k > -d ? prev[k + d - 2] : -1;
      const xUp = k < d ? prev[k + d] : -1;
      const canRemove = xDown !== -1 && xDown < n;
      const canAdd = xUp !== -1 && xUp - k <= m;
      if (!canRemove && !canAdd) continue;
      let xx;
      if (canRemove && (!canAdd || xDown >= xUp - 1)) xx = xDown + 1;
      else xx = xUp;
      let yy = xx - k;
      while (xx < n && yy < m && a[xx] === b[yy]) {
        xx++;
        yy++;
      }
      cur[k + d] = xx;
      if (xx >= n && yy >= m) {
        dEnd = d;
        kEnd = k;
        trace.push(cur);
        break outer;
      }
    }
    trace.push(cur);
  }
  if (dEnd < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  const rev = [];
  let d = dEnd;
  let k = kEnd;
  x = trace[d][k + d];
  y = x - k;
  while (d > 0) {
    const prev = trace[d - 1];
    const xDown = k > -d ? prev[k + d - 2] : -1;
    const xUp = k < d ? prev[k + d] : -1;
    const canRemove = xDown !== -1 && xDown < n;
    const canAdd = xUp !== -1 && xUp - k <= m;
    let move;
    let xPre;
    if (canRemove && (!canAdd || xDown >= xUp - 1)) {
      move = DELETE;
      xPre = xDown + 1;
    } else {
      move = INSERT;
      xPre = xUp;
    }
    if (x > xPre) rev.push([KEEP, x - xPre]);
    rev.push([move, 1]);
    if (move === DELETE) {
      k = k - 1;
      x = xDown;
    } else {
      k = k + 1;
      x = xUp;
    }
    y = x - k;
    d--;
  }
  if (x > 0) rev.push([KEEP, x]);
  rev.reverse();
  const runs = [];
  for (const [kind, count] of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** One covered line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function pushLine(out, op, id, texts, hasNL) {
  out.push(op, texts[id], hasNL[id] ? '\n' : '\n%\n');
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const { a, b, texts, hasNL } = tokenizePair(input.old, input.new);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  runs.push(...editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushLine(out, '=', a[at], texts, hasNL);
      for (let i = 0; i < c.dels; i++) pushLine(out, '-', a[c.o + i], texts, hasNL);
      for (let i = 0; i < c.ins; i++) pushLine(out, '+', b[c.p + i], texts, hasNL);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', a[at], texts, hasNL);
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input: the patch, as one JSON string. */
export function run(input) {
  return diffPatch(input);
}
