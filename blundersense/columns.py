"""Which columns a model may see, and which would be cheating.

The extractor writes both. Everything a model uses is listed here by group, so an experiment can
switch a group off and measure what it was worth.
"""

SKILL = ["mover_rating", "opp_rating"]
CLOCK = ["clock_s", "opp_clock_s", "clock_share", "base_s", "inc_s"]
EVAL = ["win_before", "eval_is_mate"]
HISTORY = ["ply", "prev_opp_drop", "prev_own_drop"]
POSITION = [
    "in_check",
    "legal_moves",
    "legal_captures",
    "legal_checks",
    "own_material",
    "opp_material",
    "pieces_left",
    "own_hanging",
    "opp_hanging",
    "has_mate_in_1",
    "faces_mate_in_1",
    "castling",
]

GROUPS = {
    "skill": SKILL,
    "clock": CLOCK,
    "eval": EVAL,
    "history": HISTORY,
    "position": POSITION,
}

# Only known after the move is played. Never a model input.
AFTER_THE_MOVE = ["after_win", "after_drop", "after_mark", "played_from", "played_to", "spent_s"]


def features(*groups: str) -> list[str]:
    """Columns for the named groups, or for every group when none are named."""
    chosen = [column for group in (groups or GROUPS) for column in GROUPS[group]]
    leaked = set(chosen) & set(AFTER_THE_MOVE)
    if leaked:
        raise ValueError(f"these columns are only known after the move: {sorted(leaked)}")
    return chosen
