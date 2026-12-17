---
name: zsh-no-word-split
description: zsh does not word-split unquoted $VAR; never pass a file list via one variable to git stash/rm; never run a bare `git stash pop`
metadata:
  type: feedback
---

In this Mac's zsh, `FILES="a b c"; git stash push -- $FILES` passes ONE pathspec, so the push fails silently and a following `git stash pop` pops an unrelated old stash (`stash@{0}` "w3b3 worktree before switching to unified main") — it once spilled 9 untracked files into a worktree (13/12, removed after cmp against `stash@{0}^3`).

**Why:** the stash list is shared by every worktree of the repo; a stray pop can mix old work into a live branch.

**How to apply:** to test against old sources, copy current files to the scratchpad and `git show HEAD:<f> > <f>`, then copy back and `cmp` the diff; use arrays (`files=(a b c); git ... -- $files`) or literal paths; never use `git stash pop` in these worktrees. Related: [[post-review-round-2026-12-12]].
