//! What each legal move would win or lose at first glance, and what is being threatened.
//!
//! How easy it is to go wrong depends on how many moves are fine. A look at every move, with nothing
//! but exchanges on single squares, says a lot about that and takes well under a millisecond.

use shakmaty::{Board, Chess, Color, Move, Position, Role, Square, attacks};

use crate::features::{orient, value};
use crate::tactics::{boxed_in, captured, passed_pawns, pinned, static_gain};

/// No square, for the first move of a game.
pub const NOWHERE: u8 = 64;
const MATE: i32 = 20;

#[derive(Clone, Debug, PartialEq)]
pub struct Outlook {
    /// Attackers on every square, 4 bits each in the order of the board: own ones up to 3, then
    /// four times the enemy's up to 3.
    pub attacks: [u8; 32],
    /// The most that a move wins, after the best answer on a single square. Negative when something
    /// is lost whatever happens.
    pub best_gain: i8,
    /// The same for the second best move.
    pub next_gain: i8,
    /// Moves that come out as well as the best one.
    pub best_moves: u8,
    /// Moves that lose the exchange or more, compared with the best one.
    pub bad_moves: u8,
    /// What an average move gives away, compared with the best one.
    pub average_loss: f32,
    /// The most the enemy would win if the mover passed, and everything that hangs added up.
    pub threat: u8,
    pub threats: u8,
    pub own_pinned: u8,
    pub opp_pinned: u8,
    /// Enemy attacks on the squares around a king.
    pub own_king_attacks: u8,
    pub opp_king_attacks: u8,
    /// How far the furthest passed pawn has come, 2 to 7. 0 without one.
    pub own_passed: u8,
    pub opp_passed: u8,
    pub own_boxed_in: bool,
    pub opp_boxed_in: bool,
    /// The enemy's last move, from the mover's side of the board.
    pub last_from: u8,
    pub last_to: u8,
    /// Value of what it took, and the most that taking back wins.
    pub last_took: u8,
    pub take_back: u8,
}

/// The most `side` can win on any square, and all of it together.
fn takings(board: &Board, side: Color) -> (i32, i32) {
    let mut found = (0, 0);
    for sq in board.by_color(!side) {
        if board.role_at(sq) != Some(Role::King) {
            let gain = static_gain(board, sq, side);
            found = (found.0.max(gain), found.1 + gain);
        }
    }
    found
}

/// Material a move wins, less what the enemy can take next.
fn net(pos: &Chess, m: Move) -> i32 {
    let mut next = pos.clone();
    next.play_unchecked(m);
    if next.is_check() && next.is_checkmate() {
        return MATE;
    }
    let promoted = m.promotion().map_or(0, |role| i32::from(value(role)) - 1);
    captured(m) + promoted - takings(next.board(), next.turn()).0
}

fn ring_attacks(board: &Board, side: Color) -> u8 {
    let Some(king) = board.king_of(side) else {
        return 0;
    };
    let ring = attacks::king_attacks(king);
    ring.into_iter()
        .map(|sq| board.attacks_to(sq, !side, board.occupied()).count() as u8)
        .sum()
}

fn furthest(board: &Board, side: Color) -> u8 {
    passed_pawns(board, side)
        .into_iter()
        .map(|sq| u32::from(orient(sq, side).rank()) as u8 + 1)
        .max()
        .unwrap_or(0)
}

pub fn look(pos: &Chess, last: Option<Move>) -> Outlook {
    let (board, us) = (pos.board(), pos.turn());
    let mut squares = [0u8; 32];
    for sq in Square::ALL {
        let count = |side| {
            let all = board.attacks_to(sq, side, board.occupied());
            all.count().min(3) as u8
        };
        let index = usize::from(orient(sq, us));
        squares[index / 2] |= (count(us) + 4 * count(!us)) << (4 * (index % 2));
    }

    let mut nets: Vec<i32> = pos.legal_moves().iter().map(|&m| net(pos, m)).collect();
    nets.sort_unstable_by(|a, b| b.cmp(a));
    let best = nets.first().copied().unwrap_or(0);
    let given_away = nets.iter().map(|n| (best - n).min(9) as f32).sum::<f32>();
    let small = |n: i32| n.clamp(-20, 20) as i8;
    let (threat, threats) = takings(board, !us);

    let last_to = last.map(|m| m.to());
    let from = last.and_then(|m| m.from());
    let seen = |sq: Option<Square>| sq.map_or(NOWHERE, |sq| u8::from(orient(sq, us)));
    Outlook {
        attacks: squares,
        best_gain: small(best),
        next_gain: small(nets.get(1).copied().unwrap_or(-MATE)),
        best_moves: nets.iter().filter(|&&n| n == best).count().min(255) as u8,
        bad_moves: nets.iter().filter(|&&n| n <= best - 2).count().min(255) as u8,
        average_loss: given_away / nets.len().max(1) as f32,
        threat: threat.min(255) as u8,
        threats: threats.min(255) as u8,
        own_pinned: pinned(board, us).count() as u8,
        opp_pinned: pinned(board, !us).count() as u8,
        own_king_attacks: ring_attacks(board, us),
        opp_king_attacks: ring_attacks(board, !us),
        own_passed: furthest(board, us),
        opp_passed: furthest(board, !us),
        own_boxed_in: boxed_in(board, us),
        opp_boxed_in: boxed_in(board, !us),
        last_from: seen(from),
        last_to: seen(last_to),
        last_took: last.map_or(0, |m| captured(m) as u8),
        take_back: last_to.map_or(0, |sq| static_gain(board, sq, us).clamp(0, 255) as u8),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use shakmaty::{CastlingMode, fen::Fen, san::San};

    fn at(fen: &str) -> Chess {
        let fen: Fen = fen.parse().unwrap();
        fen.into_position(CastlingMode::Standard).unwrap()
    }

    #[test]
    fn nothing_to_win_or_lose_at_the_start() {
        let found = look(&Chess::default(), None);
        assert_eq!((found.best_gain, found.next_gain), (0, 0));
        assert_eq!((found.best_moves, found.bad_moves), (20, 0));
        assert_eq!((found.threat, found.own_passed), (0, 0));
        assert_eq!((found.last_from, found.last_to), (NOWHERE, NOWHERE));
        // e2 is the 13th square. King, queen, bishop and knight guard it, and that counts as 3.
        assert_eq!(found.attacks[12 / 2] & 15, 3);
    }

    #[test]
    fn sees_what_hangs_and_how_many_moves_save_it() {
        // Black to move. The pawn on d4 attacks the knight on e5, which nobody guards.
        let pos = at("6k1/5ppp/8/4n3/3P4/8/5PPP/6K1 b - - 0 30");
        let found = look(&pos, None);
        assert_eq!((found.threat, found.threats), (3, 3));
        assert_eq!(found.best_gain, 0);
        // King and pawn moves leave the knight where it is.
        assert!(found.bad_moves >= 7, "{found:?}");
        assert!(found.average_loss > 1.0);
        assert_eq!(found.opp_passed, 4, "the pawn on d4");
    }

    #[test]
    fn knows_what_was_just_taken() {
        let mut pos = at("6k1/5ppp/3p4/4n3/8/5N2/5PPP/6K1 w - - 0 30");
        let takes: San = "Nxe5".parse().unwrap();
        let m = takes.to_move(&pos).unwrap();
        pos.play_unchecked(m);
        let found = look(&pos, Some(m));
        assert_eq!((found.last_took, found.take_back), (3, 3));
        assert_eq!(found.best_gain, 3);
        assert_eq!(found.best_moves, 1);
        // Seen from Black's side, e5 is e4.
        assert_eq!(found.last_to, 28);
    }

    #[test]
    fn a_mate_beats_everything() {
        let found = look(&at("6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 30"), None);
        assert_eq!((found.best_gain, found.best_moves), (20, 1));
        assert!(found.opp_boxed_in);
        assert!(found.own_king_attacks == 0);
    }
}
