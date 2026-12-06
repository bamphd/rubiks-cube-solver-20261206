# Rubik's Cube Solver — make.fun rubiks-cube-solver-01-run-20261206

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/bamphd/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/bamphd/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

Entry for the [make.fun Rubik's Cube solver bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

A Kociemba two-phase solver in TypeScript (Node 22, standard library only).
Reads 54-letter facelet strings from `/input/<id>/cube.txt` and writes a
move sequence to `/output/<id>/solution.txt` for each of the 10 instances.

All coordinate and pruning tables are generated at runtime; the search is
budgeted by node count (never the clock), so two executions write identical
bytes. Pass A secures a valid solution for every cube, pass B improves each
one across three cube axes (UD, FB, RL) and the inverse cube under one
global node budget.

Run locally on the practice set:

    mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
