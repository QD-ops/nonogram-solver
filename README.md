# nonogram-solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/QD-ops/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/QD-ops/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram (paint-by-numbers) solver: one program answers 10 puzzles in a
single run. Each puzzle's clues are in `/input/<id>/puzzle.txt`; the solver
writes `/output/<id>/solution.txt` — one line per row, `#` filled, `.` empty.

How it solves: exact line solving (forward/backward placement DP) to a fixed
point, failed-literal probing, then depth-first search that alternates line
solving with one probing sweep per node and branches on the first unknown
cell of the most constrained line. The wall budget is spent by work counted
in line solves, never by the clock, so two executions write the same bytes.

## Run it

```sh
node main.ts
```

Local practice run (kit scorer, practice set): **600,000** — the 6 smaller
puzzles solved (22×17 up to 49×40); the four 60–70 puzzles are still open.
House baseline (line-guess 1.0.0) scores 200,000 on the same set.

---

Entered on [make.fun](https://make.fun/?ref=g74r06b1&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards
