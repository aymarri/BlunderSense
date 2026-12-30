"""Draws the charts used in the reports.

    python -m blundersense.figures --results reports/first-results \
        --test data/rows/2026-11.parquet --persistence reports/persistence \
        --gaps reports/trainable-positions --narrow reports/narrow-themes \
        --scores reports/own-scores --ratings reports/chess-com
    python -m blundersense.figures --better reports/better-model --test new.parquet
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import polars as pl

from blundersense.data import load
from blundersense.metrics import calibration_bins

INK, MUTED, GRID = "#191919", "#666666", "#e6e6e6"
BLUE, ORANGE, AQUA = "#257de0", "#f47230", "#00b894"

plt.rcParams.update(
    {
        "font.family": "DejaVu Sans",
        "font.size": 10,
        "text.color": INK,
        "axes.edgecolor": GRID,
        "axes.labelcolor": MUTED,
        "axes.titlesize": 12,
        "axes.titleweight": "bold",
        "axes.titlelocation": "left",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "axes.grid": True,
        "grid.color": GRID,
        "grid.linewidth": 0.8,
        "axes.axisbelow": True,
        "figure.facecolor": "white",
    }
)


def save(figure: plt.Figure, path: Path) -> None:
    figure.savefig(path, dpi=200, bbox_inches="tight")
    plt.close(figure)


def calibration(y: np.ndarray, p: np.ndarray, path: Path) -> None:
    predicted, observed, _ = calibration_bins(y, p, bins=20)
    figure, axes = plt.subplots(figsize=(5.2, 4.6))
    top = 100 * max(predicted.max(), observed.max()) * 1.06
    axes.plot([0, top], [0, top], color=MUTED, linewidth=1, linestyle=(0, (4, 3)))
    axes.text(top * 0.70, top * 0.76, "perfect honesty", color=MUTED, rotation=41, ha="center")
    axes.plot(
        100 * predicted,
        100 * observed,
        color=BLUE,
        linewidth=2,
        marker="o",
        markersize=7,
        markeredgecolor="white",
        markeredgewidth=1.5,
    )
    axes.set(
        xlim=(0, top),
        ylim=(0, top),
        xlabel="Predicted chance of a blunder (%)",
        ylabel="How often it happened (%)",
        title="When it says 20%, is it 20%?",
    )
    save(figure, path)


def clock_and_rating(test: pl.DataFrame, path: Path) -> None:
    """Blunder rate as the clock runs down, for three levels of player."""
    edges = [0, 5, 10, 20, 40, 80, 160, 10_000]
    names = ["<5", "5-9", "10-19", "20-39", "40-79", "80-159", "160+"]
    levels = [("under 1300", 0, 1300, ORANGE), ("1600 to 1899", 1600, 1900, BLUE)]
    levels.append(("2200 and up", 2200, 9999, AQUA))
    figure, axes = plt.subplots(figsize=(6.4, 4.2))
    blitz = test.filter(pl.col("speed") == "blitz")
    for label, low, high, colour in levels:
        group = blitz.filter(pl.col("mover_rating").is_between(low, high, closed="left"))
        rates, errors = [], []
        for a, b in zip(edges, edges[1:], strict=False):
            y = group.filter(pl.col("clock_s").is_between(a, b, closed="left"))["blunder"]
            rate = y.mean() if len(y) >= 200 else np.nan
            rates.append(100 * rate)
            errors.append(196 * np.sqrt(rate * (1 - rate) / max(len(y), 1)))
        x = np.arange(len(names))
        rates, errors = np.array(rates), np.array(errors)
        axes.fill_between(x, rates - errors, rates + errors, color=colour, alpha=0.15, linewidth=0)
        axes.plot(x, rates, color=colour, linewidth=2, marker="o", markersize=6)
        axes.annotate(
            label, (x[-1], rates[-1]), xytext=(8, 0), textcoords="offset points", va="center"
        )
    axes.set_xticks(range(len(names)), names)
    axes.set_ylim(0, None)
    axes.set_xlim(-0.2, len(names) + 0.35)
    axes.set(
        xlabel="Seconds left on the clock",
        ylabel="Blunders per 100 decisions",
        title="Blunders by clock and rating, blitz",
    )
    save(figure, path)


def persistence(results: dict, path: Path) -> None:
    """How well each measurement repeats between two halves of a player's games."""
    rows = [
        (theme, found["relative"])
        for theme, found in results["themes"].items()
        if "relative" in found
    ]
    rows.sort(key=lambda item: item[1]["r"])
    rows.append(("general level", results["themes"]["everything"]["excess"]))
    figure, axes = plt.subplots(figsize=(6.4, 0.42 * len(rows) + 1.3))
    places = [*range(len(rows) - 1), len(rows) - 0.5]
    for i, (name, c) in zip(places, rows, strict=True):
        colour = ORANGE if name == "general level" else BLUE
        axes.plot([c["low"], c["high"]], [i, i], color=colour, linewidth=2, solid_capstyle="round")
        axes.plot(c["r"], i, "o", markersize=8, color=colour)
        axes.annotate(
            f"{c['r']:.2f}",
            (c["r"], i),
            xytext=(0, 7),
            textcoords="offset points",
            ha="center",
            bbox={"facecolor": "white", "edgecolor": "none", "pad": 0.5},
        )
    axes.axvline(0, color=INK, linewidth=1)
    axes.set_yticks(places, [name for name, _ in rows], color=INK)
    axes.set_xlim(-0.5, 1)
    axes.set_ylim(-0.6, places[-1] + 0.8)
    axes.grid(axis="y", visible=False)
    axes.set(
        xlabel="Agreement between two halves of a player's games (0 = pure luck, 1 = perfect)",
        title="Your general level repeats. Single themes barely do.",
    )
    save(figure, path)


def narrow(themes: dict, path: Path) -> None:
    """Own agreement of every narrow theme, in whichever way of halving looks worse for it."""
    rows = []
    for name, found in themes.items():
        splits = [f for f in found.values() if isinstance(f, dict) and "own_agreement" in f]
        if splits and found["verdict"] != "too rare":
            rows.append((name, min(splits, key=lambda f: f["own_agreement"])))
    rows.sort(key=lambda item: (item[0] == "general level", item[1]["own_agreement"]))
    figure, axes = plt.subplots(figsize=(6.4, 0.3 * len(rows) + 1.4))
    places = [*range(len(rows) - 1), len(rows) - 0.4]
    for i, (name, c) in zip(places, rows, strict=True):
        colour = ORANGE if name == "general level" else BLUE
        axes.plot([c["low"], c["high"]], [i, i], color=colour, linewidth=2, solid_capstyle="round")
        axes.plot(c["own_agreement"], i, "o", markersize=7, color=colour)
        axes.text(1.02, i, f"{c['own_agreement']:.2f}", va="center", clip_on=False)
    axes.axvline(0, color=INK, linewidth=1)
    axes.axvline(1 / 3, color=INK, linewidth=1, linestyle=(0, (4, 3)))
    axes.text(1 / 3, places[-1] + 0.75, " pass mark", color=INK, va="center")
    axes.set_yticks(places, [name for name, _ in rows], color=INK)
    axes.set_xlim(-0.5, 1)
    axes.set_ylim(-0.6, places[-1] + 1.1)
    axes.grid(axis="y", visible=False)
    axes.set(
        xlabel="Agreement between two halves of a player's games (0 = pure luck, 1 = perfect)",
        title="Do narrow themes last?",
    )
    save(figure, path)


def gaps(results: dict, path: Path) -> None:
    """Predicted against real gap between players 200 points apart, on equally hard decisions."""
    figure, axes = plt.subplots(figsize=(5.6, 4.8))
    top = 0.0
    for tenths, colour, label in [
        (results["untuned"]["by_tenth"], ORANGE, "the model at its word"),
        (results["by_tenth"], BLUE, "after correction"),
    ]:
        predicted, real, low, high = np.array(
            [[t[name] for name in ["predicted", "real", "low", "high"]] for t in tenths]
        ).T
        axes.vlines(predicted, low, high, color=colour, linewidth=2)
        axes.plot(
            predicted,
            real,
            "o",
            color=colour,
            markersize=8,
            markeredgecolor="white",
            markeredgewidth=1.5,
            label=label,
        )
        top = max(top, 1.08 * predicted.max(), 1.08 * high.max())
    axes.plot([0, top], [0, top], color=MUTED, linewidth=1, linestyle=(0, (4, 3)), zorder=0)
    axes.text(top * 0.87, top * 0.80, "perfect honesty", color=MUTED, rotation=41, ha="center")
    axes.legend(frameon=False, loc="upper left", labelcolor=INK)
    axes.set(
        xlim=(0, top),
        ylim=(0, top),
        xlabel="Predicted gap (blunders per 100 decisions)",
        ylabel="Real gap",
        title="How much do 200 rating points help?",
    )
    save(figure, path)


def score_sizes(months: dict, scale: dict, path: Path) -> None:
    """Blunders by Lichess's scores, month after month, and the factor of each period."""
    names = list(months)
    values = [month["blunders in 100 moves"] for month in months.values()]
    figure, axes = plt.subplots(figsize=(8, 3.4))
    axes.plot(range(len(names)), values, color=BLUE, linewidth=2)
    years = [i for i, name in enumerate(names) if name.endswith("-01")]
    axes.set_xticks(years, [names[i][:4] for i in years])
    axes.set_ylim(0, 11.5)
    axes.set_ylabel("blunders in 100 moves")
    axes.grid(axis="x", visible=False)
    axes.set_title("Same kind of games, scored by Lichess", pad=12)
    starts = []
    for period in scale["periods"]:
        month = str(max(period["from"], 20170401))
        starts.append(names.index(f"{month[:4]}-{month[4:6]}"))
    for start, end, period in zip(starts, [*starts[1:], None], scale["periods"], strict=True):
        if start:
            axes.axvline(start, color=GRID, linewidth=1.2)
        middle = (start + (len(names) if end is None else end)) / 2
        # The last two periods are too short for a label of their own.
        if end is not None and end - start > 3:
            label = f"x{period['factor']:.2f}"
            axes.text(middle, 10.6, label, ha="center", color=INK, fontsize=9)
    save(figure, path)


def conversions(speeds: dict, path: Path) -> None:
    """What a chess.com rating means on Lichess, one panel for each speed."""
    figure, panels = plt.subplots(1, len(speeds), figsize=(7.6, 3.0), sharex=True, sharey=True)
    for axes, (name, found) in zip(panels, speeds.items(), strict=True):
        at = [int(rating) for rating in found["lichess"]]
        there, low, high = (
            np.array([said[key] for said in found["lichess"].values()])
            for key in ("rating", "low", "high")
        )
        axes.plot([500, 1900], [500, 1900], color=MUTED, linewidth=1, linestyle=(0, (4, 3)))
        axes.fill_between(at, low, high, color=BLUE, alpha=0.18, linewidth=0)
        axes.plot(at, there, color=BLUE, linewidth=2, marker="o", markersize=5)
        for x, y in zip(at, there, strict=True):
            axes.annotate(f"{y:.0f}", (x, y), (0, 8), textcoords="offset points", ha="right")
        axes.set_title(name.capitalize())
        axes.set_xticks(at)
        axes.set_yticks([*at, at[-1] + 400])
        axes.set_xlim(300, 1950)
        axes.set_xlabel("rating on chess.com")
    panels[0].set_ylabel("like this on Lichess")
    panels[0].text(1080, 780, "same number", color=MUTED, fontsize=9)
    save(figure, path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--results", type=Path)
    parser.add_argument("--test", type=Path)
    parser.add_argument("--persistence", type=Path)
    parser.add_argument("--gaps", type=Path)
    parser.add_argument("--narrow", type=Path)
    parser.add_argument("--scores", type=Path)
    parser.add_argument("--ratings", type=Path)
    parser.add_argument("--better", type=Path, help="with --test: rows that better.py kept")
    args = parser.parse_args()

    if args.results and args.test:
        report = json.loads((args.results / "results.json").read_text())
        test = load(args.test, threshold=report["threshold"])
        p = pl.read_parquet(args.results / "predictions.parquet")[report["best"]].to_numpy()
        calibration(test["blunder"].to_numpy(), p, args.results / "calibration.png")
        clock_and_rating(test, args.results / "clock-and-rating.png")
    if args.better and args.test:
        test = load(args.test)
        y, p = test["blunder"].to_numpy(), test["typical"].to_numpy()
        calibration(y, p, args.better / "calibration.png")
    if args.persistence:
        found = json.loads((args.persistence / "results.json").read_text())
        persistence(found, args.persistence / "themes.png")
    if args.gaps:
        gaps(json.loads((args.gaps / "results.json").read_text()), args.gaps / "gaps.png")
    if args.narrow:
        found = json.loads((args.narrow / "results.json").read_text())
        narrow(found["themes"], args.narrow / "themes.png")
    if args.scores:
        months, scale = (
            json.loads((args.scores / f"{name}.json").read_text()) for name in ("months", "scale")
        )
        score_sizes(months, scale, args.scores / "scores.png")
    if args.ratings:
        found = json.loads((args.ratings / "conversion.json").read_text())["speeds"]
        found["blitz"] = json.loads((args.ratings / "blitz.json").read_text())
        conversions(found, args.ratings / "conversion.png")


if __name__ == "__main__":
    main()
