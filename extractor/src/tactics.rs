//! Small tactical facts read off the board: what can be won, forks, pins and back rank mates.
//!
//! These are quick static checks, not a search. They say what a position looks like. Whether it
//! really wins something is for the engine to confirm.

use shakmaty::{Bitboard, Board, Chess, Color, Move, Position, Rank, Role, Square, attacks};

use crate::features::value;

/// Winning the exchange (rook for bishop or knight) is the least that counts as winning material.
pub const WINS_MATERIAL: i32 = 2;

fn worth(role: Role) -> i32 {
    // The king comes last in every exchange and is never given up.
    if role == Role::King {
        100
    } else {
        i32::from(value(role))
    }
}

fn cheapest(board: &Board, among: Bitboard) -> Option<(Square, Role)> {
    among
        .into_iter()
        .filter_map(|sq| Some((sq, board.role_at(sq)?)))
        .min_by_key(|&(_, role)| worth(role))
}

/// Material `side` gains by starting captures on `to` with the piece on `from`, when both sides
/// then take back with their cheapest piece for as long as it pays. Pins are not considered.
pub fn exchange(board: &Board, side: Color, from: Square, to: Square, captured: i32) -> i32 {
    let mut occupied = board.occupied().without(from);
    let Some(role) = board.role_at(from) else {
        return 0;
    };
    let mut on_square = worth(role);
    let mut gains = vec![captured];
    let mut turn = !side;
    loop {
        let attackers = board.attacks_to(to, turn, occupied) & occupied;
        let Some((next, role)) = cheapest(board, attackers) else {
            break;
        };
        let guarded = !(board.attacks_to(to, !turn, occupied) & occupied).is_empty();
        if role == Role::King && guarded {
            break;
        }
        gains.push(on_square - gains.last().expect("never empty"));
        on_square = worth(role);
        occupied = occupied.without(next);
        turn = !turn;
    }
    while gains.len() > 1 {
        let last = gains.pop().expect("more than one");
        let before = gains.last_mut().expect("one left");
        *before = -last.max(-*before);
    }
    gains[0]
}

/// Value of what a move takes.
pub fn captured(m: Move) -> i32 {
    m.capture().map_or(0, worth)
}

/// What the side to move gains with this capture.
pub fn capture_gain(pos: &Chess, m: Move) -> i32 {
    match m.from() {
        Some(from) if m.is_capture() => {
            exchange(pos.board(), pos.turn(), from, m.to(), captured(m))
        }
        _ => 0,
    }
}

/// The most the side to move can gain by capturing on each square, for squares where it gains.
pub fn winnable(pos: &Chess) -> Vec<(Square, i32)> {
    let mut found: Vec<(Square, i32)> = Vec::new();
    for &m in &pos.legal_moves() {
        if !m.is_capture() {
            continue;
        }
        let gain = capture_gain(pos, m);
        if gain <= 0 {
            continue;
        }
        match found.iter_mut().find(|(sq, _)| *sq == m.to()) {
            Some(entry) => entry.1 = entry.1.max(gain),
            None => found.push((m.to(), gain)),
        }
    }
    found
}

/// The same position with the other side to move. Not possible while in check.
pub fn passed(pos: &Chess) -> Option<Chess> {
    if pos.is_check() {
        return None;
    }
    pos.clone().swap_turn().ok()
}

/// What `side` could gain on `sq` if it were their turn, read off the board alone.
pub fn static_gain(board: &Board, sq: Square, side: Color) -> i32 {
    let Some(target) = board.role_at(sq) else {
        return 0;
    };
    let attackers = board.attacks_to(sq, side, board.occupied());
    cheapest(board, attackers).map_or(0, |(from, role)| {
        let guarded = !board.attacks_to(sq, !side, board.occupied()).is_empty();
        if role == Role::King && guarded {
            0
        } else {
            exchange(board, side, from, sq, worth(target)).max(0)
        }
    })
}

/// The pieces a fork by this move would hit, or `None` when it is not a fork.
///
/// The forking piece must be safe from capture and attack two or more of: the king, a piece worth
/// more than itself, an undefended piece. Pawns are not targets.
pub fn fork(pos: &Chess, m: Move) -> Option<Vec<Square>> {
    let us = pos.turn();
    let mut next = pos.clone();
    next.play_unchecked(m);
    let (board, to) = (next.board(), m.to());
    if m.is_castle() || next.is_checkmate() {
        return None;
    }
    let role = board.role_at(to)?;
    let targets: Vec<Square> = (board.attacks_from(to) & board.by_color(!us))
        .into_iter()
        .filter(|&sq| match board.role_at(sq) {
            Some(Role::King) => true,
            Some(Role::Pawn) | None => false,
            Some(target) => {
                worth(target) > worth(role)
                    || board.attacks_to(sq, !us, board.occupied()).is_empty()
            }
        })
        .collect();
    if targets.len() < 2 {
        return None;
    }
    let safe = next
        .legal_moves()
        .iter()
        .filter(|reply| reply.is_capture() && reply.to() == to)
        .all(|&reply| capture_gain(&next, reply) <= 0);
    safe.then_some(targets)
}

/// Pieces of `side`, pawns aside, that cannot leave the line between their king and an enemy piece.
pub fn pinned(board: &Board, side: Color) -> Bitboard {
    let Some(king) = board.king_of(side) else {
        return Bitboard::EMPTY;
    };
    let enemy = board.by_color(!side);
    let straight = attacks::rook_attacks(king, Bitboard::EMPTY) & board.rooks_and_queens();
    let diagonal = attacks::bishop_attacks(king, Bitboard::EMPTY) & board.bishops_and_queens();
    let mut found = Bitboard::EMPTY;
    for sniper in (straight | diagonal) & enemy {
        let between = attacks::between(king, sniper) & board.occupied();
        if between.count() == 1 {
            found |= between & board.by_color(side);
        }
    }
    found & !board.pawns()
}

pub fn first_rank(side: Color) -> Rank {
    side.fold_wb(Rank::First, Rank::Eighth)
}

/// The king is on its first rank and every square in front of it is blocked or guarded.
pub fn boxed_in(board: &Board, side: Color) -> bool {
    let Some(king) = board.king_of(side) else {
        return false;
    };
    if king.rank() != first_rank(side) {
        return false;
    }
    let front = attacks::king_attacks(king) & !Bitboard::from_rank(king.rank());
    front.into_iter().all(|sq| {
        board.by_color(side).contains(sq)
            || !board.attacks_to(sq, !side, board.occupied()).is_empty()
    })
}

/// Every move that gives checkmate at once.
pub fn mates_in_one(pos: &Chess) -> Vec<Move> {
    pos.legal_moves()
        .iter()
        .copied()
        .filter(|&m| {
            let mut next = pos.clone();
            next.play_unchecked(m);
            next.is_checkmate()
        })
        .collect()
}

/// A mate by a rook or queen that lands on the first rank of a king that stands there too.
pub fn is_back_rank_mate(pos: &Chess, mate: Move) -> bool {
    let them = !pos.turn();
    let home = first_rank(them);
    let role = mate.promotion().unwrap_or(mate.role());
    matches!(role, Role::Rook | Role::Queen)
        && mate.to().rank() == home
        && pos.board().king_of(them).is_some_and(|k| k.rank() == home)
}

/// Pawns of `side` with no enemy pawn in front of them on their own or a neighbouring file.
pub fn passed_pawns(board: &Board, side: Color) -> Bitboard {
    let own = board.pawns() & board.by_color(side);
    let enemy = board.pawns() & board.by_color(!side);
    own.into_iter()
        .filter(|&pawn| {
            !enemy.into_iter().any(|e| {
                let ahead = if side.is_white() {
                    e.rank() > pawn.rank()
                } else {
                    e.rank() < pawn.rank()
                };
                ahead && e.file().distance(pawn.file()) <= 1
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use shakmaty::{CastlingMode, fen::Fen, san::San};

    fn position(fen: &str) -> Chess {
        fen.parse::<Fen>()
            .unwrap()
            .into_position(CastlingMode::Standard)
            .unwrap()
    }

    fn mv(pos: &Chess, san: &str) -> Move {
        san.parse::<San>().unwrap().to_move(pos).unwrap()
    }

    fn gain(fen: &str, san: &str) -> i32 {
        let pos = position(fen);
        capture_gain(&pos, mv(&pos, san))
    }

    #[test]
    fn counts_exchanges_to_the_end() {
        assert_eq!(gain("4k3/8/8/3r4/8/8/3R4/4K3 w - - 0 1", "Rxd5"), 5);
        assert_eq!(gain("4k3/8/4p3/3n4/8/8/3R4/4K3 w - - 0 1", "Rxd5"), 3 - 5);
        assert_eq!(gain("4k3/8/4p3/3n4/4P3/8/3R4/4K3 w - - 0 1", "exd5"), 3);
        // A second rook behind the first joins in, so the knight falls after all.
        assert_eq!(gain("3rk3/8/8/3n4/8/8/3R4/3RK3 w - - 0 1", "Rxd5"), 3);
        // A king may take back only when nothing else guards the square.
        assert_eq!(gain("8/8/3k4/3n4/8/8/3R4/3RK3 w - - 0 1", "Rxd5"), 3);
        assert_eq!(gain("8/8/3k4/3n4/8/8/3R4/4K3 w - - 0 1", "Rxd5"), 3 - 5);
    }

    #[test]
    fn a_real_fork_needs_two_targets_and_a_safe_square() {
        let good = position("r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1");
        assert_eq!(fork(&good, mv(&good, "Nc7+")).unwrap().len(), 2);
        // The bishop guards c7, so the knight would simply be taken.
        let guarded = position("r3k3/8/3b4/3N4/8/8/8/4K3 w - - 0 1");
        assert!(fork(&guarded, mv(&guarded, "Nc7+")).is_none());
        // Two defended knights are not worth less than a knight.
        let defended = position("4k3/8/2p1p3/1n3n2/8/2N5/8/4K3 w - - 0 1");
        assert!(fork(&defended, mv(&defended, "Ne4")).is_none());
        let pawns = position("4k3/2p1p3/8/8/2N5/8/8/4K3 w - - 0 1");
        assert!(
            fork(&pawns, mv(&pawns, "Nd6+")).is_none(),
            "taken by a pawn"
        );
    }

    #[test]
    fn sees_pins_to_the_king_only() {
        let pos = position("4k3/4n3/8/8/8/8/8/4RK2 b - - 0 1");
        assert_eq!(pinned(pos.board(), Color::Black).count(), 1);
        let two = position("4k3/4n3/4n3/8/8/8/8/4RK2 b - - 0 1");
        assert!(pinned(two.board(), Color::Black).is_empty());
        let pawn = position("4k3/4p3/8/8/8/8/8/4RK2 b - - 0 1");
        assert!(pinned(pawn.board(), Color::Black).is_empty());
    }

    #[test]
    fn a_boxed_in_king_and_its_mate() {
        let pos = position("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
        assert!(boxed_in(pos.board(), Color::Black));
        assert!(!boxed_in(pos.board(), Color::White));
        let mates = mates_in_one(&pos);
        assert_eq!(mates.len(), 1);
        assert!(is_back_rank_mate(&pos, mates[0]));
        let luft = position("6k1/5pp1/7p/8/8/8/8/R5K1 w - - 0 1");
        assert!(!boxed_in(luft.board(), Color::Black));
    }

    #[test]
    fn passed_pawns_look_at_neighbouring_files() {
        let pos = position("4k3/8/8/1p6/8/8/p2p2P1/4K3 w - - 0 1");
        assert_eq!(passed_pawns(pos.board(), Color::White).count(), 1);
        assert_eq!(passed_pawns(pos.board(), Color::Black).count(), 3);
        let stopped = position("4k3/2p5/8/8/3P4/8/8/4K3 w - - 0 1");
        assert!(passed_pawns(stopped.board(), Color::White).is_empty());
        assert!(passed_pawns(stopped.board(), Color::Black).is_empty());
    }
}
