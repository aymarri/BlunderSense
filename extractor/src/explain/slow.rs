//! Reasons that take longer to show: a pawn, a piece some moves later, a threat that cannot be met,
//! an ending, or a draw by checks. The rules are in reports/explanations/PROTOCOL-2.md.

use shakmaty::{Bitboard, Chess, Position, Role, san::SanPlus};

use super::{Found, Kind, Line, Odds, balance, only_pawns, role_at};
use crate::tactics::{self, WINS_MATERIAL};

/// How many moves of the winner a reader will follow.
const FAR: usize = 5;
/// Winning chances from which an ending counts as won, and up to which it still counts as open.
const WON: f64 = 0.9;
const OPEN: f64 = 0.65;
/// How far from an even score a draw by checks may be.
const EVEN: f64 = 0.03;
/// Fewer checks than this could be a coincidence.
const CHECKS: usize = 3;

pub(super) fn reasons(line: &Line, odds: Option<Odds>) -> Vec<Found> {
    let threat = threat(line);
    let all = [
        odds.and_then(|odds| perpetual(line, odds)),
        odds.and_then(|odds| pawn_ending(line, odds)),
        promotion(line),
        // The same gain in other words. If it is too small for a threat, it stays unsaid.
        (threat.is_none().then(|| later(line))).flatten(),
        threat,
        pawn(line),
    ];
    all.into_iter().flatten().collect()
}

/// Nothing but checks, until a position comes back.
fn perpetual(line: &Line, odds: Odds) -> Option<Found> {
    if (odds.with - 0.5).abs() > EVEN {
        return None;
    }
    let same = |a: &Chess, b: &Chess| a.board() == b.board() && a.turn() == b.turn();
    let back = (1..line.stops.len()).find(|&i| {
        line.stops[..i]
            .iter()
            .any(|stop| same(stop, &line.stops[i]))
    })?;
    let mut given = line.stops[1..=back].iter().step_by(2);
    let checks = given.len();
    (checks >= CHECKS && given.all(|stop| stop.is_check()))
        .then(|| Found::new(Kind::Perpetual, back, None))
}

fn pawn_ending(line: &Line, odds: Odds) -> Option<Found> {
    let decided = odds.with >= WON && odds.without <= OPEN;
    let let_go = odds.without <= 1.0 - WON && odds.with >= 1.0 - OPEN && odds.with <= OPEN;
    if !decided && !let_go {
        return None;
    }
    let from = line.stops.iter().take(3).position(only_pawns)?;
    // At least one move, so that there is something to show.
    let until = from.max(1);
    (line.stops.len() > until).then(|| Found {
        decided,
        ..Found::new(Kind::PawnEnding, until, None)
    })
}

/// A pawn becomes a piece that is still there when the line ends.
fn promotion(line: &Line) -> Option<Found> {
    let mut own = line.moves.iter().enumerate().step_by(2).take(FAR);
    let (at, m) = own.find(|(_, m)| m.is_promotion())?;
    let mut square = m.to();
    for (i, step) in line.moves.iter().enumerate().skip(at + 1) {
        let winner = i % 2 == 0;
        if winner && step.from() == Some(square) {
            square = step.to();
        } else if !winner && step.to() == square {
            return None;
        }
    }
    // Walk back to where the pawn stood when the line began.
    let earlier = line.moves[..at].iter().rev().skip(1).step_by(2);
    let home = earlier.fold(m.from()?, |sq, step| match step.from() {
        Some(from) if step.to() == sq => from,
        _ => sq,
    });
    Some(Found::new(
        Kind::Promotion,
        at + 1,
        Some((home, Role::Pawn)),
    ))
}

/// A quiet move, and what it would do next if nobody did anything about it.
fn threat(line: &Line) -> Option<Found> {
    let first = line.moves[0];
    let (start, after) = (&line.stops[0], &line.stops[1]);
    if first.is_capture() || first.is_promotion() || after.is_check() {
        return None;
    }
    let next = tactics::passed(after)?;
    let before = tactics::winnable(start);
    let capture = |m: &&shakmaty::Move| {
        m.is_capture()
            && tactics::capture_gain(&next, **m) >= WINS_MATERIAL
            // What was there for the taking before is not the point of this move.
            && !before.iter().any(|&(sq, gain)| sq == m.to() && gain >= WINS_MATERIAL)
    };
    let moves = next.legal_moves();
    let mates = tactics::mates_in_one(&next);
    let would = mates.first().or_else(|| {
        let captures = moves.iter().filter(capture);
        captures.max_by_key(|m| tactics::capture_gain(&next, **m))
    })?;
    let found = Found::new(Kind::Threat, falls_by(line, WINS_MATERIAL)?, None);
    Some(Found {
        threat: Some(SanPlus::from_move(next, *would).to_string()),
        ..found
    })
}

/// The number of moves after which the winner is this much ahead for good, at a quiet point.
fn falls_by(line: &Line, least: i32) -> Option<usize> {
    let winner = line.stops[0].turn();
    let start = balance(&line.stops[0], winner);
    let calm =
        |pos: &Chess| !pos.is_check() && tactics::winnable(pos).iter().all(|&(_, gain)| gain <= 0);
    let quiet: Vec<(usize, i32)> = line
        .stops
        .iter()
        .enumerate()
        .skip(1)
        .filter(|(_, pos)| calm(pos))
        .map(|(i, pos)| (i, balance(pos, winner) - start))
        .collect();
    let last_short = quiet.iter().rposition(|&(_, gain)| gain < least);
    let (until, _) = *quiet.get(last_short.map_or(0, |i| i + 1))?;
    // A quiet answer at the end proves nothing more.
    let idle = until % 2 == 0 && !line.moves[until - 1].is_capture();
    let until = if idle { until - 1 } else { until };
    (until.div_ceil(2) <= FAR).then_some(until)
}

fn later(line: &Line) -> Option<Found> {
    Some(Found::new(
        Kind::Later,
        falls_by(line, WINS_MATERIAL)?,
        None,
    ))
}

/// The first move takes a pawn, and nothing comes back for it.
fn pawn(line: &Line) -> Option<Found> {
    let first = line.moves[0];
    let pawns: Bitboard = line.stops[0].board().pawns();
    (first.capture() == Some(Role::Pawn) && pawns.contains(first.to())).then(|| {
        let role = role_at(&line.stops[0], first.to()).expect("a pawn");
        Found::new(Kind::Pawn, 1, Some((first.to(), role)))
    })
}
