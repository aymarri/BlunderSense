"""Writes the trained model as one small file that the browser app can read.

    python -m blundersense.export --judge models/judge --out app/public/model.bin

To make the numbers that the app's tests compare themselves with:

    extractor/target/release/blundersense-extractor app/public/example.pgn --out data/ex.parquet
    python -m blundersense.export --rows data/ex.parquet --expected app/tests/judged.json

The reader is extractor/src/judge.rs. Both sides store the same numbers in the same order:
trees first, then the network with each batch normalisation folded into its convolution.
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import struct
from pathlib import Path

import numpy as np
import torch

from blundersense import columns
from blundersense.data import load
from blundersense.judge import Judge
from blundersense.net import Block, BlunderNet


def not_above(values: np.ndarray) -> np.ndarray:
    """The nearest 32 bit number that is not larger.

    Inputs are 32 bit and thresholds are 64 bit. Rounding down keeps every "x <= threshold" exactly
    as it was. Ordinary rounding could move a threshold past an input.
    """
    small = values.astype(np.float32)
    return np.where(small > values, np.nextafter(small, np.float32(-np.inf)), small)


def tree_bytes(text: str) -> bytes:
    """One tree from LightGBM's own text format."""

    def field(name: str, kind) -> np.ndarray:
        return np.array(re.search(rf"^{name}=(.*)$", text, re.M).group(1).split(), dtype=kind)

    # 2 means a plain number where a missing value would go left. Nothing is ever missing here.
    if set(field("decision_type", int)) != {2} or "num_cat=0" not in text:
        raise ValueError("only plain numeric splits are supported")
    splits = zip(
        field("split_feature", int).tolist(),
        field("left_child", int).tolist(),
        field("right_child", int).tolist(),
        not_above(field("threshold", np.float64)).tolist(),
        strict=True,
    )
    packed = [struct.pack("<Bhhf", *split) for split in splits]
    leaves = field("leaf_value", np.float64).astype("<f4").tobytes()
    return struct.pack("<I", len(packed)) + b"".join(packed) + leaves


def flat(values: torch.Tensor) -> bytes:
    """With 16 bits for each number, which is exact enough and half the download."""
    return values.detach().numpy().astype("<f2").tobytes()


def dense_bytes(layer: torch.nn.Linear) -> bytes:
    return flat(layer.weight.T) + flat(layer.bias)


def conv_bytes(conv: torch.nn.Conv2d, norm: torch.nn.BatchNorm2d) -> bytes:
    """Convolution and normalisation as one step, ordered by neighbour, input, output."""
    scale = norm.weight / torch.sqrt(norm.running_var + norm.eps)
    weight = conv.weight * scale[:, None, None, None]
    return flat(weight.permute(2, 3, 1, 0)) + flat(norm.bias - norm.running_mean * scale)


def block_bytes(block: Block) -> bytes:
    first = conv_bytes(block.first, block.first_norm)
    return first + conv_bytes(block.second, block.second_norm) + dense_bytes(block.adapt)


def net_bytes(net: BlunderNet) -> bytes:
    parts = [part.numpy().astype("<f4").tobytes() for part in (net.middle, net.scale)]
    parts += [flat(table.weight) for table in (net.pieces, net.attacks, net.marks)]
    parts += [flat(net.squares[0].flatten(1).T)]
    parts += [dense_bytes(net.situation[0]), dense_bytes(net.situation[2])]
    parts += [block_bytes(block) for block in net.blocks]
    return b"".join([*parts, dense_bytes(net.head[0]), dense_bytes(net.head[2])])


def model_bytes(judge: Judge) -> bytes:
    text = judge.trees.model.model_to_string()
    names = re.search(r"^feature_names=(.*)$", text, re.M).group(1).split()
    if names != columns.everything():
        raise ValueError("the trees were trained on other columns")
    trees = [tree_bytes(part) for part in text.split("\nTree=")[1:]]
    head = b"BSM2" + struct.pack("<3fI", *judge.weights, len(trees))
    return head + b"".join(trees) + net_bytes(judge.net.eval())


def as_stored(net: BlunderNet) -> BlunderNet:
    """The same network with the rounded numbers of the file, so that the app can be held to them."""
    net = copy.deepcopy(net).eval()

    with torch.no_grad():
        for block in net.blocks:
            for conv, norm in ((block.first, block.first_norm), (block.second, block.second_norm)):
                scale = norm.weight / torch.sqrt(norm.running_var + norm.eps)
                norm.bias -= norm.running_mean * scale
                conv.weight *= scale[:, None, None, None]
                norm.running_mean.zero_()
                norm.running_var.fill_(1 - norm.eps)
                norm.weight.fill_(1)
        for values in net.parameters():
            values.copy_(values.half())
    return net


def expected(judge: Judge, path: Path) -> str:
    """Every decision's chance and whether it was a blunder, for the app to reproduce."""
    rows = load(path)
    judge.net = as_stored(judge.net)
    keys = rows.select("game_id", "ply", "white_to_move", "blunder").iter_rows()
    found = {
        f"{game}/{ply}": [round(float(chance), 6), white, blunder]
        for (game, ply, white, blunder), chance in zip(keys, judge.predict(rows), strict=True)
    }
    return json.dumps(found, separators=(",", ":")) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--judge", type=Path, default=Path("models/judge"))
    parser.add_argument("--out", type=Path, default=Path("app/public/model.bin"))
    parser.add_argument("--rows", type=Path, help="extracted games to judge for the app's tests")
    parser.add_argument("--expected", type=Path, help="where to write what this side says of them")
    args = parser.parse_args()
    judge = Judge.load(args.judge)
    if args.rows:
        args.expected.write_text(expected(judge, args.rows))
        return
    data = model_bytes(judge)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes(data)
    print(f"{len(data) / 1e6:.1f} MB written to {args.out}")


if __name__ == "__main__":
    main()
