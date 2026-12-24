//! The narrow themes of stage 5, as fixed in `reports/narrow-themes/PROTOCOL.md`.
//!
//! Situations are known before the move. Ways of going wrong describe the board after it. Each
//! list is stored as one number with a bit per theme, in the order below.

use shakmaty::{Chess, Color, File, Move, Piece, Position, Role, Square};

use crate::tactics::{self, WINS_MATERIAL};

pub const SITUATIONS: [&str; 16] = [
    "free material",
    "knight fork to find",
    "other fork to find",
    "knight fork against you",
    "piece under attack",
    "pinned piece",
    "weak back rank",
    "after a trade",
    "time to take back",
    "rook endgame",
    "pawn endgame",
    "minor piece endgame",
    "queen endgame",
    "dangerous passed pawn",
    "opposite castling",
    "king in the centre",
];

pub const WAYS: [&str; 8] = [
    "bad square",
    "ignored threat",
    "uncovered piece",
    "walked into a knight fork",
    "walked into another fork",
    "walked into mate",
    "walked into a back rank mate",
    "wrong capture",
];

/// Ways of going wrong are only worked out for moves that lose at least this much, to save time.
pub const LOST_SOMETHING: f32 = 0.10;

fn bits(flags: &[bool]) -> u32 {
    flags
        .iter()
        .enumerate()
        .fold(0, |all, (i, &flag)| all | (u32::from(flag) << i))
}

/// Whether the side to move has a fork with a knight, and with anything else.
fn forks(pos: &Chess) -> (bool, bool) {
    let (mut knight, mut other) = (false, false);
    for &m in &pos.legal_moves() {
        let seen = if m.role() == Role::Knight {
            &mut knight
        } else {
            &mut other
        };
        if !*seen && tactics::fork(pos, m).is_some() {
            *seen = true;
        }
    }
    (knight, other)
}

fn wins_material(pos: &Chess) -> bool {
    tactics::winnable(pos)
        .iter()
        .any(|&(_, gain)| gain >= WINS_MATERIAL)
}

fn count(pos: &Chess, side: Color, role: Role) -> usize {
    pos.board().by_piece(Piece { color: side, role }).count()
}

/// `last` holds the previous two moves, the most recent first.
pub fn situations(pos: &Chess, last: [Option<Move>; 2], ply: u16) -> u32 {
    let (us, board) = (pos.turn(), pos.board());
    let (knight_fork, other_fork) = forks(pos);
    let threats = tactics::passed(pos);
    let taken = |m: Option<Move>| m.filter(|m| m.is_capture()).map(|m| m.to());
    let just_taken = taken(last[0]);
    let trade_over = just_taken.is_some() && just_taken == taken(last[1]);

    let has = |side, role| count(pos, side, role) > 0;
    let both = |role| has(us, role) && has(!us, role);
    let any = |role| has(us, role) || has(!us, role);
    let minors = any(Role::Knight) || any(Role::Bishop);
    let queens = both(Role::Queen);
    let king = |side| board.king_of(side).expect("both kings are on the board");
    let wing = |side| match king(side).file() {
        File::A | File::B | File::C => -1,
        File::D | File::E => 0,
        _ => 1,
    };
    let steps_to_queen = |pawn: Square| {
        let goal = tactics::first_rank(us);
        pawn.rank().distance(goal)
    };

    bits(&[
        wins_material(pos),
        knight_fork,
        other_fork,
        threats.as_ref().is_some_and(|p| forks(p).0),
        threats.as_ref().is_some_and(wins_material),
        !tactics::pinned(board, us).is_empty(),
        tactics::boxed_in(board, us) && (has(!us, Role::Rook) || has(!us, Role::Queen)),
        trade_over,
        just_taken.is_some() && !trade_over,
        both(Role::Rook) && !any(Role::Queen) && !minors,
        any(Role::Pawn) && !any(Role::Rook) && !any(Role::Queen) && !minors,
        minors && !any(Role::Rook) && !any(Role::Queen),
        queens && !any(Role::Rook) && !minors,
        tactics::passed_pawns(board, !us)
            .into_iter()
            .any(|pawn| steps_to_queen(pawn) <= 2),
        wing(us) * wing(!us) < 0 && queens,
        wing(us) == 0 && ply >= 24 && queens,
    ])
}

pub fn ways(pos: &Chess, chosen: Move, after: &Chess) -> u32 {
    let us = pos.turn();
    let to = chosen.to();
    let landed = tactics::captured(chosen);
    let threats = tactics::passed(pos).map(|p| tactics::winnable(&p));
    let before = |sq: Square| match &threats {
        Some(list) => list.iter().find(|(s, _)| *s == sq).map_or(0, |(_, g)| *g),
        // In check nobody can pass, so read the threat off the board instead.
        None => tactics::static_gain(pos.board(), sq, !us),
    };

    let (mut bad_square, mut ignored, mut uncovered) = (false, false, false);
    for (sq, gain) in tactics::winnable(after) {
        if sq == to && !chosen.is_castle() {
            bad_square |= gain - landed >= WINS_MATERIAL;
        } else if gain >= WINS_MATERIAL {
            if before(sq) >= WINS_MATERIAL {
                ignored = true;
            } else {
                uncovered = true;
            }
        }
    }
    let (knight_fork, other_fork) = forks(after);
    let mates = tactics::mates_in_one(after);
    bits(&[
        bad_square,
        ignored,
        uncovered,
        knight_fork,
        other_fork,
        !mates.is_empty(),
        mates.iter().any(|&m| tactics::is_back_rank_mate(after, m)),
        chosen.is_capture(),
    ])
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

    fn names(bits: u32, list: &[&'static str]) -> Vec<&'static str> {
        (0..list.len())
            .filter(|i| bits >> i & 1 == 1)
            .map(|i| list[i])
            .collect()
    }

    fn before(fen: &str) -> Vec<&'static str> {
        names(situations(&position(fen), [None, None], 30), &SITUATIONS)
    }

    fn after(fen: &str, san: &str) -> Vec<&'static str> {
        let pos = position(fen);
        let m = san.parse::<San>().unwrap().to_move(&pos).unwrap();
        let mut next = pos.clone();
        next.play_unchecked(m);
        names(ways(&pos, m, &next), &WAYS)
    }

    #[test]
    fn names_the_endgames() {
        assert_eq!(
            before("4k3/4p3/8/8/8/8/4P3/4K3 w - - 0 1"),
            ["pawn endgame"]
        );
        let rooks = before("r3k3/4p3/8/8/8/8/4P1P1/4K2R w - - 0 1");
        assert!(
            rooks.contains(&"rook endgame") && rooks.len() <= 3,
            "{rooks:?}"
        );
        assert!(before("4k1n1/4p3/8/8/8/8/4P3/4K1B1 w - - 0 1").contains(&"minor piece endgame"));
        assert!(before("3qk3/8/8/8/8/8/4P3/4K1Q1 w - - 0 1").contains(&"queen endgame"));
    }

    #[test]
    fn sees_what_is_on_offer_and_what_is_threatened() {
        let fork = "r3k3/8/8/3N4/8/8/8/4K3";
        assert!(before(&format!("{fork} w - - 0 1")).contains(&"knight fork to find"));
        assert!(before(&format!("{fork} b - - 0 1")).contains(&"knight fork against you"));
        let loose = "4k3/8/8/3r4/8/8/3R4/4K3";
        assert!(before(&format!("{loose} w - - 0 1")).contains(&"free material"));
        assert!(before(&format!("{loose} b - - 0 1")).contains(&"piece under attack"));
    }

    #[test]
    fn sees_king_trouble() {
        assert!(before("4r1k1/8/8/8/8/8/5PPP/6K1 w - - 0 1").contains(&"weak back rank"));
        assert!(before("3qk3/8/8/8/8/8/8/3QK3 w - - 0 1").contains(&"king in the centre"));
        assert!(before("2kq4/8/8/8/8/8/8/3Q2K1 w - - 0 1").contains(&"opposite castling"));
        assert!(before("4k3/8/8/8/8/p7/8/4K3 w - - 0 1").contains(&"dangerous passed pawn"));
        assert!(!before("4k3/8/8/8/p7/8/8/4K3 w - - 0 1").contains(&"dangerous passed pawn"));
    }

    #[test]
    fn tells_a_finished_trade_from_an_open_one() {
        let mut pos = position("4k3/8/2n5/3p4/4P3/8/8/4K1N1 w - - 0 1");
        let mut last = [None, None];
        let mut seen = Vec::new();
        for san in ["exd5", "Ne7", "Nf3", "Nxd5"] {
            let m = san.parse::<San>().unwrap().to_move(&pos).unwrap();
            pos.play_unchecked(m);
            last = [Some(m), last[0]];
            seen.push(names(situations(&pos, last, 30), &SITUATIONS));
        }
        assert!(seen[0].contains(&"time to take back"));
        assert!(!seen[1].contains(&"time to take back"));
        assert!(
            seen[3].contains(&"time to take back"),
            "d5 fell two moves earlier"
        );

        let pos = position("4k3/8/8/3q4/8/8/8/4K3 w - - 0 1");
        let twice = position("4k3/3q4/4p3/3p4/4P3/8/8/4K3 w - - 0 1");
        let first = "exd5".parse::<San>().unwrap().to_move(&twice).unwrap();
        let mut middle = twice.clone();
        middle.play_unchecked(first);
        let second = "Qxd5".parse::<San>().unwrap().to_move(&middle).unwrap();
        let found = situations(&pos, [Some(second), Some(first)], 30);
        assert!(names(found, &SITUATIONS).contains(&"after a trade"));
    }

    #[test]
    fn tells_the_ways_of_going_wrong_apart() {
        // The queen steps onto a square guarded by a pawn.
        let queen = "6k1/8/3p4/8/8/8/4Q3/4K3 w - - 0 1";
        assert_eq!(after(queen, "Qe5"), ["bad square"]);
        // The rook on a1 was already attacked by the bishop, and it is left there.
        let ignored = "4k3/6b1/8/8/8/8/7P/R3K3 w - - 0 1";
        let found = after(ignored, "h3");
        assert!(found.contains(&"ignored threat") && !found.contains(&"uncovered piece"));
        assert!(
            found.contains(&"walked into another fork"),
            "Bc3+ hits both"
        );
        // Here the pawn on b2 shielded the rook until it moved.
        let opened = "4k3/6b1/8/8/8/8/1P6/R3K3 w - - 0 1";
        assert!(after(opened, "b4").contains(&"uncovered piece"));
        let mate = after("3r2k1/8/8/8/8/8/3R1PPP/6K1 w - - 0 1", "Rb2");
        assert!(mate.contains(&"walked into mate"));
        assert!(mate.contains(&"walked into a back rank mate"));
    }

    #[test]
    fn a_fair_trade_is_not_a_bad_square() {
        let even = "4k3/8/2p5/3n4/8/2N5/8/4K3 w - - 0 1";
        assert_eq!(after(even, "Nxd5"), ["wrong capture"]);
    }
}
