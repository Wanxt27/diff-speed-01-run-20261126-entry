# Fast makefun-diff 1.0.0 drop-in — Diff two texts faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Wanxt27/diff-speed-01-run-20261126-entry/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Wanxt27/diff-speed-01-run-20261126-entry/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0 for the [make.fun bounty](https://make.fun/bounty/diff-speed-01-run-20261126) — diff two texts faster. It returns exactly the same patch on every case: the practice set matches the reference byte for byte (4/4), plus 224 randomized differential cases and 2 freshly generated instances (8/8), and 24 hand-made edge cases (empty texts, no trailing newline, CRLF, identical texts, single-line, fully different texts).

## How it wins

The house baseline spends its time allocating one path object per (d, k) pair of Myers's search, plus one per snake. This entry spends a few integer ops per pair instead:

1. **Line interning** — every distinct line is interned once to a small integer id (two lines share an id only when they are the same code units, newline or its absence included, so id equality is line equality), and the whole search runs on `Int32Array`s.
2. **Typed-array Myers** — the forward search keeps one small `Int32Array` per edit count d, holding per diagonal the old-text position the furthest path of d edits reaches after its snake, with the reference's exact tie-break (the deletion when a deletion and an insertion reach the same point, no edge pruning, snakes followed fully). The backtrack walks the found path back out of the trace, re-deciding each step with the same tie-break, so the runs are the forward search's own path — not just any shortest script.
3. **Same patch builder** — the patch is built from the runs exactly as the reference builds it (header, hunks with 3 lines of context, deletions before insertions, `%` lines for lines with no trailing newline).

Deterministic: no clock, no randomness, no network — two runs write byte-identical output. Practice set: ~2.9x faster than the house baseline in-process (median ~386 ms vs ~1,110 ms for 4 cases, ~100k lines); cold end-to-end (fresh process, JSON parse included) faster too.

## Run

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` at the repository root reads `/input/cases.json` and writes `/output/answers.json` (Node 22, standard library only). `solve.js` is the dependency-free ES module whose `run(input)` returns makefun-diff's answer for one case's input.

## Referral

Earn money making things with AI on make.fun: https://make.fun/r/qzc860x6
