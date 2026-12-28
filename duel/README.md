# Beat a 2250

Two real positions, both played by someone rated 1400 to 1599. In exactly one of them they
blundered. Which one? A strong human answers without seeing the model's choices, then both are
scored on the same rounds.

> **Dropped on 28 December 2026.** Nobody has played it, so there is no result and no claim that the
> model beats a person. The page still works and the answers stay sealed.

**To play:** download this folder and open `index.html` in any browser. It needs no internet.
There are 240 rounds. You can finish from round 200, stop at any time and carry on later.

## Why the result can be trusted

- **Nobody chose the rounds.** They were drawn at random from November 2026, a month the model
  never learned from. Both positions in a round come from games of the same speed.
- **Same information.** The page shows everything the model was told: board, ratings, clocks, the
  engine's winning chances before the move, and what the last two moves gave away. It also marks the
  opponent's last move on the board, which the model does not get to see.
- **The model went first.** `fingerprint.txt` is a hash of the rounds, the truth and the model's
  answers. The scorer refuses to run if any of them changed.
- **No running score.** Nobody can stop at a moment that suits them.
- **Luck is measured.** With 200 to 240 rounds, only a gap of about 10 points or more is likely
  to stand out from chance. A smaller gap gets reported as undecided.

`sealed.txt` holds the answers. It is scrambled so that nobody reads them by accident, but it is not
encrypted, so please do not decode it before playing.

## Files

| File | What it is |
|---|---|
| `index.html` | The test, in one file |
| `template.html` | The page without the rounds |
| `pairs.json` | The rounds |
| `sealed.txt`, `fingerprint.txt` | The answers, and proof that they were fixed first |
| `expected.json` | What the model and two rules of thumb score on many rounds drawn the same way |

To score an answer sheet copied from the page:

```bash
python -m blundersense.duel score --answers my-answers.json
```

The pieces are Colin M.L. Burnett's, as shipped with python-chess (GPL).
