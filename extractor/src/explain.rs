//! Says in plain English what went wrong with a move, and only what an engine line proves.
//!
//! The input is a position, the move played, and two lines from an engine: the best play before the
//! move and the best reply after it. A pattern such as a fork is only mentioned when the line really
//! goes on to win something with it. When nothing simple fits, the answer is silence.

use serde::{Deserialize, Serialize};
use shakmaty::{
    Bitboard, CastlingMode, Chess, Color, Move, Position, Role, Square, attacks, fen::Fen,
    san::SanPlus, uci::UciMove,
};

use crate::features::value;
use crate::fen_of;
use crate::tactics::{self, WINS_MATERIAL};

mod slow;
mod words;

pub use words::name;

/// How many of the winner's own moves may pass before the point of a line shows.
const PATIENCE: usize = 3;
/// The engine at hand has to agree that the move cost at least this much winning chances. Without
/// that, a slower engine called it a blunder for reasons this one cannot see, so it stays silent.
const MUST_COST: f64 = 0.15;
/// A gain has to hold up over this many moves at the end of a line.
const LOOK_BACK: usize = 6;
/// How far a second look is followed, and how much of its end has to agree.
const PROOF_MOVES: usize = 16;
const PROOF_END: usize = 4;

#[derive(Debug, Deserialize)]
pub struct Question {
    pub fen: String,
    /// All moves are written like `e2e4` or `e7e8q`.
    pub played: String,
    /// Best play from the position itself, the best move first.
    #[serde(default)]
    pub best: Vec<String>,
    /// Best play after the move, the opponent's reply first.
    #[serde(default)]
    pub reply: Vec<String>,
    /// Winning chances of the player, from 0 to 1, with the best move and after the move played.
    pub before: Option<f64>,
    pub after: Option<f64>,
    /// Best play from the positions that an earlier answer asked to look at.
    #[serde(default)]
    pub proof: Proof<Vec<String>>,
}

/// Something for each side of an explanation: what went wrong, and what was missed.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
pub struct Proof<T> {
    pub wrong: Option<T>,
    pub missed: Option<T>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Mate,
    BackRankMate,
    HangingPiece,
    PinnedDefender,
    Fork,
    Pin,
    Skewer,
    DiscoveredAttack,
    TrappedPiece,
    RemovedDefender,
    Promotion,
    Stalemate,
    Pawn,
    Later,
    Threat,
    PawnEnding,
    Perpetual,
}

#[derive(Clone, Debug, Serialize)]
pub struct Claim {
    pub kind: Kind,
    /// One short sentence.
    pub text: String,
    /// What there is to say on top of that, for those who ask why.
    pub detail: Option<String>,
    /// The proof, in ordinary chess notation, as far as it is needed.
    pub line: Vec<String>,
    /// Squares worth marking on a board.
    pub squares: Vec<String>,
}

#[derive(Debug, Default, Serialize)]
pub struct Answer {
    pub played: String,
    pub best: Option<String>,
    /// What the move allowed.
    pub wrong: Option<Claim>,
    /// What the best move would have won.
    pub missed: Option<Claim>,
    /// Why the best move solves the problem, when that is simple to say.
    pub cure: Option<String>,
    /// Positions that need a look of their own before there is something to say about them. With
    /// the lines from there in `Question::proof`, the same question gets its full answer.
    pub look: Proof<String>,
}

/// A pattern found in a line, before it is put into words.
struct Found {
    kind: Kind,
    /// Moves of the line needed to prove it.
    until: usize,
    /// The piece that falls, where it stands before the line starts, and what it is.
    target: Option<(Square, Role)>,
    others: Vec<(Square, Role)>,
    /// The move that is threatened.
    threat: Option<String>,
    /// An ending is won, and not just no longer lost.
    decided: bool,
}

impl Found {
    fn new(kind: Kind, until: usize, target: Option<(Square, Role)>) -> Found {
        Found {
            kind,
            until,
            target,
            others: Vec::new(),
            threat: None,
            decided: false,
        }
    }

    fn with(self, others: Vec<(Square, Role)>) -> Found {
        Found { others, ..self }
    }
}

/// Winning chances of the side that starts a line, had the line been avoided, and with it.
#[derive(Clone, Copy)]
struct Odds {
    without: f64,
    with: f64,
}

/// A line of play with the position before every move and after the last.
struct Line {
    moves: Vec<Move>,
    stops: Vec<Chess>,
}

impl Line {
    fn follow(start: &Chess, text: &[String]) -> Line {
        let (mut moves, mut stops) = (Vec::new(), vec![start.clone()]);
        for word in text {
            let here = stops.last().expect("never empty");
            let Some(m) = word
                .parse::<UciMove>()
                .ok()
                .and_then(|uci| uci.to_move(here).ok())
            else {
                break;
            };
            let mut next = here.clone();
            next.play_unchecked(m);
            moves.push(m);
            stops.push(next);
        }
        Line { moves, stops }
    }

    fn sans(&self, count: usize) -> Vec<String> {
        let taken = self.moves.iter().take(count);
        taken
            .zip(&self.stops)
            .map(|(&m, pos)| SanPlus::from_move(pos.clone(), m).to_string())
            .collect()
    }

    fn mates(&self) -> bool {
        self.stops.last().is_some_and(|p| p.is_checkmate())
    }

    /// Material for `side` at the quiet points of the line, where nothing hangs and nobody is in
    /// check, from the given move on. Only the end of the line counts.
    fn quiet(&self, side: Color, from: usize) -> Vec<i32> {
        let from = from.max(self.stops.len().saturating_sub(LOOK_BACK));
        let calm = |pos: &&Chess| {
            !pos.is_check() && tactics::winnable(pos).iter().all(|&(_, gain)| gain <= 0)
        };
        let late = self.stops.iter().skip(from).filter(calm);
        late.map(|pos| balance(pos, side)).collect()
    }

    /// Material for `side` once the dust has settled. `None` when the line never gets there.
    fn settled(&self, side: Color) -> Option<i32> {
        self.quiet(side, 1).pop()
    }

    /// The least that `side` has at any quiet point once a pattern has played out.
    fn secured(&self, side: Color, found: &Found) -> Option<i32> {
        self.quiet(side, found.until).into_iter().min()
    }
}

fn balance(pos: &Chess, side: Color) -> i32 {
    pos.board()
        .iter()
        .map(|(_, piece)| {
            let worth = i32::from(value(piece.role));
            if piece.color == side { worth } else { -worth }
        })
        .sum()
}

fn role_at(pos: &Chess, sq: Square) -> Option<Role> {
    pos.board().role_at(sq)
}

/// Reasons why the side to move at the start of the line comes out ahead, the simplest first.
/// `landed` is what the other side took on the move before.
fn reasons(line: &Line, landed: i32, odds: Option<Odds>) -> Vec<Found> {
    let start = &line.stops[0];
    let Some(&first) = line.moves.first() else {
        return Vec::new();
    };
    if line.mates() {
        // An odd number of moves means the side that started gave the mate.
        if line.moves.len().is_multiple_of(2) {
            return Vec::new();
        }
        let last = line.moves.len() - 1;
        let back = tactics::is_back_rank_mate(&line.stops[last], line.moves[last])
            && walled_in(&line.stops[last + 1]);
        let kind = if back { Kind::BackRankMate } else { Kind::Mate };
        return vec![Found::new(kind, line.moves.len(), None)];
    }
    let quick = [
        hanging(start, first, landed),
        fork(line),
        skewer(line),
        discovered(line),
        pin(line),
        trapped(line),
        removed_defender(line),
    ];
    let mut found: Vec<Found> = quick.into_iter().flatten().collect();
    found.extend(slow::reasons(line, odds));
    found
}

/// Whether a gain is big enough to talk about, and to blame on the move: `gained` is what the line
/// brings in, and `difference` how much of that the other move would have saved.
fn worth_saying(found: &Found, gained: i32, difference: i32) -> bool {
    let least = match (found.kind, found.target) {
        (Kind::Pawn, _) => 1,
        // A new queen that costs a rook on the way is not what the sentence promises.
        (Kind::Promotion, _) => 5,
        (Kind::Later, _) => WINS_MATERIAL,
        // Of the threats that came to two points, one in six did not hold up.
        (Kind::Threat, _) => 3,
        (_, None) => return true,
        // A knight or bishop that only comes out as a point or two is too close to call.
        (_, Some((_, Role::Knight | Role::Bishop))) => 3,
        (_, Some(_)) => WINS_MATERIAL,
    };
    gained >= least && difference >= least.min(WINS_MATERIAL)
}

/// The simplest reason that is worth saying and holds up. Or the position that has to be looked at
/// first, when that is not known yet.
fn first_proven(
    all: Vec<Found>,
    fits: impl Fn(&Found) -> bool,
    gained: impl Fn(&Found) -> i32,
    line: &Line,
    start: i32,
    proof: Option<&[String]>,
) -> (Option<Found>, Option<String>) {
    for found in all.into_iter().filter(fits) {
        if !needs_proof(found.kind) {
            return (Some(found), None);
        }
        let after = &line.stops[1];
        let Some(proof) = proof else {
            return (None, Some(fen_of(after)));
        };
        if holds(&found, gained(&found), start, after, proof) {
            return (Some(found), None);
        }
    }
    (None, None)
}

/// Some reasons only show over several moves, and one line is not enough to trust them.
fn needs_proof(kind: Kind) -> bool {
    matches!(kind, Kind::Pawn | Kind::Later | Kind::Threat)
}

/// Whether a second look, from the position after the first move of a line, comes to a similar
/// gain for `winner`. `start` is what that side had before.
fn holds(found: &Found, claimed: i32, start: i32, after: &Chess, proof: &[String]) -> bool {
    let winner = !after.turn();
    let line = Line::follow(after, &proof[..proof.len().min(PROOF_MOVES)]);
    let mut last: Vec<i32> = (line.stops.iter().skip(1).rev().take(PROOF_END))
        .map(|pos| balance(pos, winner) - start)
        .collect();
    if line.mates() {
        // An even number of moves means that the winner had the last one.
        return line.moves.len().is_multiple_of(2);
    }
    if last.is_empty() {
        return false;
    }
    last.sort_unstable();
    // Twice the median, to stay with whole numbers.
    let middle = last[(last.len() - 1) / 2] + last[last.len() / 2];
    let least = match found.kind {
        Kind::Pawn => 3,
        Kind::Later => 2 * claimed.min(3),
        _ => 2 * WINS_MATERIAL,
    };
    middle >= least
}

/// The mated king stands behind its own pieces, which is what makes it a back rank mate.
fn walled_in(end: &Chess) -> bool {
    let (board, side) = (end.board(), end.turn());
    board.king_of(side).is_some_and(|king| {
        let front = attacks::king_attacks(king) & !Bitboard::from_rank(king.rank());
        (front & !board.by_color(side)).is_empty()
    })
}

fn hanging(start: &Chess, first: Move, landed: i32) -> Option<Found> {
    let role = first.capture().filter(|&r| value(r) >= 3)?;
    let target = Some((first.to(), role));
    let gain = tactics::capture_gain(start, first);
    if gain - landed >= WINS_MATERIAL {
        return Some(Found::new(Kind::HangingPiece, 1, target));
    }
    // On paper the piece is protected, but a protector that is pinned to its king cannot take back.
    let loser = !start.turn();
    let mut next = start.clone();
    next.play_unchecked(first);
    let can_take_back = next.legal_moves().iter().any(|m| m.to() == first.to());
    let stuck = tactics::pinned(next.board(), loser)
        & next
            .board()
            .attacks_to(first.to(), loser, next.board().occupied());
    if can_take_back || tactics::captured(first) - landed < WINS_MATERIAL {
        return None;
    }
    let sq = stuck.first()?;
    Some(Found::new(Kind::PinnedDefender, 1, target).with(vec![(sq, role_at(&next, sq)?)]))
}

/// The winner's later captures in a line: the index of the move, where it came from and landed.
fn harvest(line: &Line) -> impl Iterator<Item = (usize, Square, Square)> {
    let own = line.moves.iter().enumerate().step_by(2).skip(1);
    own.take(PATIENCE - 1)
        .filter(|(_, m)| m.capture().is_some_and(|r| value(r) >= 3))
        .filter_map(|(i, m)| Some((i, m.from()?, m.to())))
}

/// True when no move since the first one landed on the square, so the same piece still stands there.
fn untouched(line: &Line, sq: Square, until: usize) -> bool {
    line.moves[1..until].iter().all(|m| m.to() != sq)
}

/// Every move of the piece on `home` still loses it.
fn no_way_out(pos: &Chess, home: Square) -> bool {
    pos.legal_moves()
        .iter()
        .filter(|m| m.from() == Some(home))
        .all(|&m| {
            let mut next = pos.clone();
            next.play_unchecked(m);
            tactics::winnable(&next)
                .iter()
                .any(|&(sq, gain)| sq == m.to() && gain - tactics::captured(m) >= WINS_MATERIAL)
        })
}

fn fork(line: &Line) -> Option<Found> {
    let (start, first) = (&line.stops[0], line.moves[0]);
    let targets = tactics::fork(start, first)?;
    let after = &line.stops[1];
    // The forking piece itself has to collect one of the pieces it attacked.
    let (until, _, prize) = harvest(line).find(|&(i, from, to)| {
        from == first.to()
            && targets.contains(&to)
            && untouched(line, to, i)
            && untouched(line, from, i)
    })?;
    let others = targets.iter().filter(|&&sq| sq != prize);
    let others = others.filter_map(|&sq| Some((sq, role_at(after, sq)?)));
    let target = Some((prize, role_at(after, prize)?));
    Some(Found::new(Kind::Fork, until + 1, target).with(others.collect()))
}

fn is_slider(role: Role) -> bool {
    matches!(role, Role::Bishop | Role::Rook | Role::Queen)
}

fn skewer(line: &Line) -> Option<Found> {
    let first = line.moves[0];
    let after = &line.stops[1];
    let king = after.board().king_of(after.turn())?;
    let giver = first.to();
    if !is_slider(role_at(after, giver)?) || !after.checkers().contains(giver) {
        return None;
    }
    let (until, _, prize) = harvest(line).find(|&(i, from, to)| {
        i == 2
            && from == giver
            && untouched(line, to, i)
            && untouched(line, from, i)
            && attacks::between(giver, to).contains(king)
    })?;
    let target = Some((prize, role_at(after, prize)?));
    Some(Found::new(Kind::Skewer, until + 1, target))
}

fn discovered(line: &Line) -> Option<Found> {
    let first = line.moves[0];
    let (start, after) = (&line.stops[0], &line.stops[1]);
    let (until, slider, prize) = harvest(line).find(|&(i, from, to)| {
        i == 2
            && from != first.to()
            && role_at(start, from).is_some_and(is_slider)
            && untouched(line, to, i)
            && untouched(line, from, i)
            && first
                .from()
                .is_some_and(|sq| attacks::between(from, to).contains(sq))
            && !start.board().attacks_from(from).contains(to)
            && after.board().attacks_from(from).contains(to)
    })?;
    let target = Some((prize, role_at(after, prize)?));
    let others = vec![(slider, role_at(after, slider)?)];
    Some(Found::new(Kind::DiscoveredAttack, until + 1, target).with(others))
}

/// Pieces that the first move of the line pinned to the king.
fn freshly_pinned(line: &Line) -> Bitboard {
    let (start, after) = (&line.stops[0], &line.stops[1]);
    let loser = after.turn();
    let fresh = tactics::pinned(after.board(), loser) & !tactics::pinned(start.board(), loser);
    let king = after.board().king_of(loser).expect("a king");
    fresh & attacks::between(line.moves[0].to(), king)
}

fn pin(line: &Line) -> Option<Found> {
    let after = &line.stops[1];
    let fresh = freshly_pinned(line);
    let (until, _, prize) = harvest(line).find(|&(i, _, to)| {
        fresh.contains(to) && untouched(line, to, i) && no_way_out(after, to)
    })?;
    let target = Some((prize, role_at(after, prize)?));
    Some(Found::new(Kind::Pin, until + 1, target))
}

fn trapped(line: &Line) -> Option<Found> {
    let (start, after) = (&line.stops[0], &line.stops[1]);
    let winner = start.turn();
    if after.is_check() || line.moves[0].is_capture() {
        return None;
    }
    let first = line.moves[0].to();
    let (until, _, taken) = harvest(line).find(|&(i, _, _)| i == 2)?;
    // Either it was taken where it stood, or it ran and was taken at the end of its run.
    let answer = line.moves[1];
    let home = if answer.to() == taken {
        answer.from()?
    } else {
        taken
    };
    let role = role_at(after, home).filter(|&r| value(r) >= 3)?;
    let attacked = after.board().attacks_from(first).contains(home);
    let was_safe = tactics::static_gain(start.board(), home, winner) < WINS_MATERIAL;
    let now_falls = tactics::static_gain(after.board(), home, winner) >= WINS_MATERIAL;
    // A queen that is pinned to its king is lost for that reason, whatever it takes on the way.
    let kind = if freshly_pinned(line).contains(home) {
        Kind::Pin
    } else {
        Kind::TrappedPiece
    };
    (attacked && was_safe && now_falls && no_way_out(after, home))
        .then(|| Found::new(kind, until + 1, Some((home, role))))
}

/// The first move takes a piece that was the only one protecting another, which then falls.
fn removed_defender(line: &Line) -> Option<Found> {
    let first = line.moves[0];
    let (start, after) = (&line.stops[0], &line.stops[1]);
    let loser = after.turn();
    let guard = first.capture()?;
    let (until, _, prize) = harvest(line).find(|&(i, _, to)| {
        let board = start.board();
        i == 2
            && to != first.to()
            && untouched(line, to, i)
            && board.attacks_to(to, loser, board.occupied()) == Bitboard::from_square(first.to())
            && unprotected(&line.stops[i], to, loser)
    })?;
    let target = Some((prize, role_at(after, prize)?));
    Some(Found::new(Kind::RemovedDefender, until + 1, target).with(vec![(first.to(), guard)]))
}

/// Nothing on the board but kings and pawns.
fn only_pawns(pos: &Chess) -> bool {
    let board = pos.board();
    board.occupied() == board.pawns() | board.kings()
}

fn unprotected(pos: &Chess, sq: Square, owner: Color) -> bool {
    let board = pos.board();
    board.attacks_to(sq, owner, board.occupied()).is_empty()
}

fn claim(line: &Line, found: &Found, (text, detail): (String, Option<String>)) -> Claim {
    let first = line.moves[0];
    let mut squares: Vec<Square> = vec![first.to()];
    squares.extend(found.target.iter().chain(&found.others).map(|&(sq, _)| sq));
    squares.dedup();
    Claim {
        kind: found.kind,
        text,
        detail,
        line: line.sans(found.until),
        squares: squares.iter().map(Square::to_string).collect(),
    }
}

/// `None` when the position or the move makes no sense.
pub fn explain(question: &Question) -> Option<Answer> {
    let fen: Fen = question.fen.parse().ok()?;
    let pos: Chess = fen.into_position(CastlingMode::Standard).ok()?;
    let us = pos.turn();
    let played = question.played.parse::<UciMove>().ok()?;
    let played = played.to_move(&pos).ok()?;
    let mut after = pos.clone();
    after.play_unchecked(played);

    let best = Line::follow(&pos, &question.best);
    let reply = Line::follow(&after, &question.reply);
    let now = balance(&pos, us);
    let best_mates = best.mates() && !best.moves.len().is_multiple_of(2);
    let best_is_mated = best.mates() && best.moves.len().is_multiple_of(2);
    let still_mates = reply.mates() && reply.moves.len().is_multiple_of(2);

    let mut answer = Answer {
        played: SanPlus::from_move(pos.clone(), played).to_string(),
        best: best.sans(1).pop(),
        ..Answer::default()
    };
    if question.best.first() == Some(&question.played) || after.is_checkmate() {
        return Some(answer);
    }
    if after.is_stalemate() {
        let king = after.board().king_of(!us).expect("a king");
        answer.wrong = Some(Claim {
            kind: Kind::Stalemate,
            text: "This is stalemate. Your opponent has no legal move and is not in check, so the \
                   game is a draw."
                .into(),
            detail: None,
            line: Vec::new(),
            squares: vec![king.to_string()],
        });
    }

    if let (Some(before), Some(after)) = (question.before, question.after)
        && before - after < MUST_COST
    {
        return Some(answer);
    }

    let odds = question.before.zip(question.after);

    // A loss only counts against the move if the best line would have avoided it.
    if !best_is_mated {
        let odds = odds.map(|(before, after)| Odds {
            without: 1.0 - before,
            with: 1.0 - after,
        });
        let lost = |found: &Found| reply.secured(!us, found).map_or(0, |b| b + now);
        let fits = |found: &Found| {
            let lost = lost(found);
            let avoidable = match best.settled(us) {
                Some(b) => b - now + lost,
                None if best.moves.is_empty() || best_mates => lost,
                None => 0,
            };
            worth_saying(found, lost, avoidable)
        };
        let all = reasons(&reply, tactics::captured(played), odds);
        let proof = question.proof.wrong.as_deref();
        let (found, look) = first_proven(all, fits, lost, &reply, -now, proof);
        answer.look.wrong = look;
        if let Some(found) = found {
            let text = words::wrong(&pos, played, &reply, &found, lost(&found));
            if let (Some(&better), Some(&first)) = (best.moves.first(), reply.moves.first())
                && best.settled(us).is_none_or(|b| b > now - WINS_MATERIAL)
            {
                answer.cure = words::cure(&pos, better, first, &found);
            }
            answer.wrong = Some(claim(&reply, &found, text));
        }
    }

    // A win only counts as missed if the move played did not keep it.
    if !still_mates {
        let odds = odds.map(|(before, after)| Odds {
            without: after,
            with: before,
        });
        let gained = |found: &Found| best.secured(us, found).map_or(0, |b| b - now);
        let kept = reply.settled(us).map_or(0, |b| (b - now).max(0));
        let said = answer.wrong.as_ref().map(|claim| claim.kind);
        let fits = |found: &Found| {
            let gained = gained(found);
            // One sentence about an ending is enough.
            let ending = found.kind == Kind::PawnEnding;
            !(ending && (said == Some(Kind::PawnEnding) || !found.decided))
                && worth_saying(found, gained, gained - kept)
        };
        let proof = question.proof.missed.as_deref();
        let (found, look) = first_proven(reasons(&best, 0, odds), fits, gained, &best, now, proof);
        answer.look.missed = look;
        if let Some(found) = found {
            let text = words::missed(&pos, &best, &found, gained(&found));
            answer.missed = Some(claim(&best, &found, text));
        }
    }
    Some(answer)
}

/// The same, with JSON on both sides, for other programs and the browser.
pub fn explain_json(question: &str) -> String {
    let answer = serde_json::from_str::<Question>(question)
        .ok()
        .and_then(|q| explain(&q));
    serde_json::to_string(&answer).expect("plain data always serialises")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str) -> Vec<String> {
        text.split_whitespace().map(String::from).collect()
    }

    /// Where a second look is asked for, it sees the same line.
    fn ask(fen: &str, played: &str, best: &str, reply: &str) -> Answer {
        let mut question = Question {
            fen: fen.into(),
            played: played.into(),
            best: words(best),
            reply: words(reply),
            before: None,
            after: None,
            proof: Proof::default(),
        };
        let first = explain(&question).unwrap();
        question.proof.wrong = first.look.wrong.map(|_| question.reply[1..].to_vec());
        question.proof.missed = first.look.missed.map(|_| question.best[1..].to_vec());
        explain(&question).unwrap()
    }

    fn wrong(fen: &str, played: &str, reply: &str) -> Option<(Kind, String)> {
        ask(fen, played, "", reply).wrong.map(said)
    }

    fn said(claim: Claim) -> (Kind, String) {
        let all = [Some(claim.text), claim.detail];
        let all: Vec<String> = all.into_iter().flatten().collect();
        (claim.kind, all.join(" "))
    }

    /// With the winning chances of the player before and after the move.
    fn judged(fen: &str, played: &str, lines: (&str, &str), chances: (f64, f64)) -> Answer {
        explain(&Question {
            fen: fen.into(),
            played: played.into(),
            best: words(lines.0),
            reply: words(lines.1),
            before: Some(chances.0),
            after: Some(chances.1),
            proof: Proof::default(),
        })
        .unwrap()
    }

    #[test]
    fn a_fork_has_to_win_something() {
        // Real games, from the Lichess puzzle database.
        let fen = "6N1/8/p1b3p1/Pp3kP1/2p2P2/P3K3/8/8 b - - 8 52";
        let (kind, text) = wrong(fen, "c4c3", "g8e7 f5e6 e7c6").unwrap();
        assert_eq!(kind, Kind::Fork);
        assert_eq!(
            text,
            "This allows Ne7+, a fork that wins the bishop. One knight attacks your king and your \
             bishop on c6."
        );
        // The same fork, but the line shows nothing being won.
        assert!(wrong(fen, "c4c3", "g8e7 f5e6").is_none());
    }

    #[test]
    fn a_forking_piece_that_was_swapped_off_gets_no_credit() {
        let fen = "5r1k/1p4pB/p1n5/4p3/3p2qP/PP1Q2Nb/1BP2K2/R3R3 w - - 1 23";
        let found = wrong(fen, "f2g1", "f8f3 d3f3 g4f3 h7e4 f3g3");
        assert!(found.is_none_or(|(kind, _)| kind != Kind::Fork));
    }

    #[test]
    fn a_pinned_piece_that_can_take_its_attacker_is_not_lost_to_the_pin() {
        let fen = "r2qr2k/pp4bp/2p2np1/4B3/3P4/2P1P2Q/P4PPP/R4RK1 b - - 0 17";
        let found = wrong(fen, "d8d7", "e5f6 d7h3 f6g7 h8g7 g2h3");
        assert!(found.is_none_or(|(kind, _)| kind != Kind::Pin));
        let real = "4kb1r/pp3ppp/2n1p3/3pP3/8/1P1Q4/PB3PPP/2r2NK1 b k - 3 18";
        let found = wrong(real, "c1e1", "d3b5 f8e7 b5b7 e8g8 b7c6").unwrap();
        assert_eq!(found.0, Kind::Pin);
    }

    #[test]
    fn names_a_back_rank_mate_only_when_the_king_is_walled_in() {
        let fen = "3r2k1/8/8/8/8/8/3R1PPP/6K1 w - - 0 1";
        let (kind, text) = wrong(fen, "d2b2", "d8d1").unwrap();
        assert_eq!(kind, Kind::BackRankMate);
        assert!(text.starts_with("This allows Rd1#, checkmate on the back rank."));
        let open = "3r2k1/8/8/8/2b5/8/3R2PP/6K1 w - - 0 1";
        assert_eq!(wrong(open, "d2b2", "d8d1 g1f2").map(|f| f.0), None);
    }

    #[test]
    fn says_why_a_piece_can_be_taken() {
        let queen = wrong("6k1/8/3p4/8/8/8/4Q3/4K3 w - - 0 1", "e2e5", "d6e5 e1e2").unwrap();

        assert!(queen.1.contains("Nothing protects it there"));
        let left = wrong("4k3/6b1/8/8/8/8/7P/R3K3 w - - 0 1", "h2h3", "g7a1 e1e2").unwrap();
        assert!(left.1.contains("was already under attack, and it still is"));
        let opened = wrong("4k3/6b1/8/8/8/8/1P6/R3K3 w - - 0 1", "b2b4", "g7a1 e1e2").unwrap();
        assert_eq!(
            opened.1,
            "Now Bxa1 wins the rook. Moving the pawn opened the way to your rook on a1."
        );
        let guard = "4k3/6b1/8/8/3N4/8/3Q3P/4K3 w - - 0 1";
        let guard = wrong(guard, "d2h6", "g7d4 e1e2").unwrap();
        assert_eq!(
            guard.1,
            "Now Bxd4 wins the knight. The queen was protecting your knight on d4."
        );
    }

    #[test]
    fn a_piece_attacked_twice_is_not_said_to_fall_to_a_cheaper_one() {
        // Two rooks attack the knight. The queen protects it, but may not take back.
        let fen = "3rk3/3r4/8/8/8/5N2/3Q4/6K1 w - - 0 1";
        let (_, text) = wrong(fen, "f3d4", "d7d4 g1h1").unwrap();
        assert!(!text.contains("worth less"), "{text}");
        assert!(text.contains("It is attacked more often than it is protected."));
        let cheap = "6k1/8/3p4/8/3P4/8/4R3/4K3 w - - 0 1";
        let (_, text) = wrong(cheap, "e2e5", "d6e5 d4e5").unwrap();
        assert!(
            text.contains("It is protected, but the pawn is worth less"),
            "{text}"
        );
    }

    #[test]
    fn a_pawn_that_promotes_with_a_fork_attacks_as_its_new_piece() {
        // The new knight on c8 attacks the king on e7 and the queen on b6.
        let fen = "8/2P5/1q2k3/8/8/8/8/7K b - - 0 1";
        let (kind, text) = wrong(fen, "e6e7", "c7c8n e7e6 c8b6").unwrap();
        assert_eq!(kind, Kind::Fork);
        assert!(text.contains("One knight attacks your king"), "{text}");
        let fen = "r7/2P1k3/8/8/8/8/7p/7K b - - 0 1";
        let (kind, _) = wrong(fen, "a8a2", "c7c8n e7e6").unwrap();
        assert_ne!(kind, Kind::Promotion, "a knight is not enough to decide it");
    }

    #[test]
    fn a_loss_that_nothing_could_prevent_is_not_blamed_on_the_move() {
        // Both rooks hang. Whatever White does, one of them goes.
        let fen = "4k3/8/8/8/8/8/1q6/R3K2R w - - 0 1";
        let same = ask(fen, "h1h2", "h1h8 e8e7 h8h7 e7f6", "b2a1 e1e2");
        assert!(same.wrong.is_some(), "the best line lost nothing");
        let lost = ask(fen, "h1h2", "h1h3 b2a1 e1e2", "b2a1 e1e2");
        assert!(lost.wrong.is_none(), "the best line lost the rook as well");
    }

    #[test]
    fn tells_what_was_missed_and_how_to_save_a_piece() {
        let answer = ask(
            "4k3/8/8/3r4/8/8/3R3P/4K3 w - - 0 1",
            "h2h3",
            "d2d5 e8e7",
            "d5d2 e1d2",
        );
        let missed = answer.missed.unwrap();
        assert_eq!(missed.kind, Kind::HangingPiece);
        assert_eq!(missed.detail.as_deref(), Some("Nothing was protecting it."));
        assert_eq!(answer.best.as_deref(), Some("Rxd5"));

        let saved = ask(
            "4k3/6b1/8/8/8/8/7P/R3K3 w - - 0 1",
            "h2h3",
            "a1a8 e8e7",
            "g7a1 e1e2",
        );
        assert!(saved.missed.is_none());
        assert!(
            saved
                .cure
                .is_none_or(|c| c == "Ra8+ moves the rook to safety.")
        );
    }

    #[test]
    fn a_new_queen_is_traced_back_to_her_pawn() {
        let fen = "4k3/8/8/8/8/p6P/8/4K3 w - - 0 1";
        let (kind, text) = wrong(fen, "h3h4", "a3a2 h4h5 a2a1q e1e2").unwrap();
        assert_eq!(kind, Kind::Promotion);
        assert!(text.contains("the pawn on a3"), "{text}");
    }

    #[test]
    fn a_promotion_that_costs_as_much_as_it_brings_is_not_mentioned() {
        // The new queen is taken two moves later.
        let fen = "4k3/8/8/8/8/p6P/8/4K2R w - - 0 1";
        let text = "a3a2 h4h5 a2a1q e1e2 a1h1";
        assert_eq!(wrong(fen, "h3h4", text).unwrap().0, Kind::Promotion);
        let taken = "a3a2 h4h5 a2a1q e1e2 a1b1 h1b1";
        assert!(wrong(fen, "h3h4", taken).is_none_or(|(kind, _)| kind != Kind::Promotion));
    }

    #[test]
    fn a_pawn_that_falls_needs_a_second_look() {
        let fen = "4k3/8/8/8/8/2b5/1P5P/6K1 w - - 0 1";
        let mut question = Question {
            fen: fen.into(),
            played: "g1h1".into(),
            best: vec![],
            reply: words("c3b2 h1g2"),
            before: None,
            after: None,
            proof: Proof::default(),
        };
        let first = explain(&question).unwrap();
        assert!(first.wrong.is_none());
        let wanted = "4k3/8/8/8/8/8/1b5P/7K w - - 0 2";
        assert_eq!(first.look.wrong.as_deref(), Some(wanted));
        // Only when it leads to more is a pawn the reason for a blunder.
        question.proof.wrong = Some(words("h1g2 b2e5 g2f3 e5h2 f3g2"));
        let (kind, text) = said(explain(&question).unwrap().wrong.unwrap());
        assert_eq!((kind, text.as_str()), (Kind::Pawn, "Now Bxb2 wins a pawn."));
        question.proof.wrong = Some(words("h1g2 b2e5 h2h4"));
        let second = explain(&question).unwrap();
        assert!(second.wrong.is_none() && second.look.wrong.is_none());
    }

    #[test]
    fn a_threat_that_can_only_be_met_by_giving_something_up() {
        // All of these are from real games.
        let fen = "r2r2k1/b2Qnppp/p1Bp4/4q3/2b5/2N1P1P1/PP1B1P1P/R3R1K1 w - - 3 17";
        let reply = "d8c8 c7c8 a8c8 c6g2 h7h6 b2b3 c4d3 a1c1 c8c7";
        let (kind, text) = wrong(fen, "d7c7", reply).unwrap();
        assert_eq!(kind, Kind::Threat);
        assert_eq!(
            text,
            "This allows Rdc8, and stopping Rxc7 costs too much. In the best line it still wins a \
             queen for a rook in 2 moves."
        );
        // A knight for a pawn is too little to be sure.
        let fen = "3b1k2/pB3n1p/8/5RPP/1P2K3/r7/8/8 b - - 2 31";
        let reply = "b7d5 a3e3 e4d4 e3e7 d5f7 g5e3 d4d3 e3h6 f7a2 f8e8";
        assert!(wrong(fen, "d8g5", reply).is_none());
    }

    #[test]
    fn material_that_falls_some_moves_later() {
        let fen = "4r3/4P3/3k1K2/8/1p6/8/8/3R4 b - - 2 52";
        let reply = "d1d4 e8e7 f6e7 c7b6 d4b4 b6c5 b4e4 c5b5 e4e6 b5c5";
        let best = "d6c5 d1c1 c5d4 c1b1 e8e7 b1b4 d4c3 f6e7 c3b4 e7f8 b4a5 f8g7 a5b4";
        let answer = ask(fen, "d6c7", best, reply);
        assert_eq!(
            answer.cure.as_deref(),
            Some("After Kc5, Rd4 would lose the rook.")
        );
        let (kind, text) = said(answer.wrong.unwrap());
        assert_eq!(kind, Kind::Later);
        assert_eq!(
            text,
            "This allows Rd4, which wins a rook for a pawn in 2 moves."
        );
        // Without the last capture, the line proves nothing.
        assert!(wrong(fen, "d6c7", "d1d4 e8e7").is_none());
    }

    #[test]
    fn a_pawn_ending_needs_the_chances() {
        let fen = "8/8/1k6/2P5/P7/2K5/P7/8 b - - 0 46";
        let lines = (
            "b6c5 c3b3 c5b6 b3b4 b6a6 a4a5",
            "c3d4 a5a6 d4d5 a6b7 d5d6 b7a7",
        );
        let lost = judged(fen, "b6a5", lines, (0.5, 0.02)).wrong.unwrap();
        let (kind, text) = said(lost);
        assert_eq!(kind, Kind::PawnEnding);
        assert_eq!(
            text,
            "This pawn ending is lost now. The best answer is Kd4."
        );
        assert!(judged(fen, "b6a5", lines, (0.5, 0.25)).wrong.is_none());

        let fen = "8/5b2/5p1k/3p1K1P/3P4/5B2/8/8 b - - 2 45";
        let lines = ("h6g7 h5h6 g7h6 f5f6", "f3h5 h6h5 f5f6 h5g4 f6e6 g4f4 e6d5");
        let traded = judged(fen, "f7h5", lines, (0.47, 0.04)).wrong.unwrap();
        assert_eq!(traded.text, "This leads to a pawn ending that is lost.");
    }

    #[test]
    fn checks_that_never_end() {
        let fen = "r2qk3/pppBb2n/3p2pQ/4n3/4P3/8/PPP2P1P/RNB1K3 b Qq - 0 14";
        let lines = (
            "d8d7 h6h7 e5f3 e1e2 d7g4 h7g8 e8d7",
            "h6h3 d7c6 h3c3 c6d7 c3h3",
        );
        let answer = judged(fen, "e8d7", lines, (0.7, 0.5));
        assert_eq!(
            answer.cure.as_deref(),
            Some("After Qxd7, Qh3 would lose the queen.")
        );
        let (kind, text) = said(answer.wrong.unwrap());
        assert_eq!(kind, Kind::Perpetual);
        assert_eq!(
            text,
            "This allows a draw by perpetual check. It starts with Qh3+, and the checks never end."
        );
        // The same line, but the engine does not call it a draw.
        let other = judged(fen, "e8d7", lines, (0.7, 0.4)).wrong;
        assert!(other.is_none_or(|c| c.kind != Kind::Perpetual));

        let fen = "1r6/2p1nQpk/R4R2/4P3/6p1/2p1P3/1P4PK/3q4 b - - 1 28";
        let lines = (
            "g4g3 h2g3 d1e1 g3f3 e1f1 f3g3 f1e1",
            "f7h5 g8h6 f6h6 g7h6 h5f7 h7h8 a6h6",
        );
        let missed = judged(fen, "e7g8", lines, (0.5, 0.02)).missed.unwrap();
        assert_eq!(missed.text, "You had a draw by perpetual check.");
    }

    #[test]
    fn stays_silent_when_its_own_engine_sees_no_blunder() {
        let question = |after: f64| Question {
            fen: "6N1/8/p1b3p1/Pp3kP1/2p2P2/P3K3/8/8 b - - 8 52".into(),
            played: "c4c3".into(),
            best: Vec::new(),
            reply: ["g8e7", "f5e6", "e7c6"].map(String::from).to_vec(),
            before: Some(0.5),
            after: Some(after),
            proof: Proof::default(),
        };
        assert!(explain(&question(0.2)).unwrap().wrong.is_some());
        assert!(explain(&question(0.4)).unwrap().wrong.is_none());
    }

    #[test]
    fn stalemate_needs_no_engine() {
        let answer = ask("2k5/8/1Q6/1K6/8/8/8/8 w - - 6 92", "b5c6", "b6d6 c8b7", "");
        assert_eq!(answer.wrong.unwrap().kind, Kind::Stalemate);
    }

    #[test]
    fn nonsense_gives_nothing() {
        assert_eq!(explain_json("not json"), "null");
        assert_eq!(explain_json(r#"{"fen":"x","played":"e2e4"}"#), "null");
        let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        let question = format!(r#"{{"fen":"{start}","played":"e2e5"}}"#);
        assert_eq!(explain_json(&question), "null");
    }
}
