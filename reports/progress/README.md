# Are you getting better?

The app shows whether your level changes over your games. This page checks that it doesn't see change
where there is only luck. The rules were written before the simulation ran, in
[PROTOCOL.md](PROTOCOL.md).

2,000 made-up players for each case, with positions from real games. Players who don't change should be
told so at least 9 times out of 10.

| Players who don't change | 30 games | 100 | 300 | 1,000 |
|---|---|---|---|---|
| the same every day | 99.9% told so | 98.8% | 96.3% | 94.7% |
| good and bad days | 99.8% | 98.5% | 92.9% | 90.05% |

**It passes, but with 1,000 games and good and bad days only just.** If real players have stronger good
and bad days than these, the app will too often see a change in very long histories. So it only looks at
the newest 1,000 games.

What it misses matters as much. These players really change, slowly from the first game to the last:

| How often it is noticed | 60 games | 100 | 300 | 1,000 |
|---|---|---|---|---|
| 20% fewer blunders at the end | 2.5% | 7.9% | 35.5% | 85% |
| 40% fewer blunders at the end | 14.5% | 37.7% | 92% | 100% |

So "no change that we can see" is not the same as "no change". With fewer than 60 games even a big step
is noticed less than one time in ten. There the app says that it has too few games.

The numbers are in [result.json](result.json) and [fewer-games.json](fewer-games.json). To repeat it:

```
node app/tools/progress-check.ts chances.json result.json
```

`chances.json` comes from 2,000 random analysed Lichess games of November 2026.

## What it can't tell

- The comparison is always with players of the rating you had at the time. If your rating goes up and you
  stay typical, you did get better. The app shows both.
- Real players differ from made-up ones. Nobody has followed real players here to see whether a change
  that the app reports goes on.
- In 2021 and 2022, all players blundered about 8% more often than players with the same rating do now
  ([measured in stage 10](../own-scores/README.md)). Somebody with games from then and from now seems to get
  better by as much without doing anything. The app says so in that case.
