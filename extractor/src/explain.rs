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
use crate::tactics::{self, WINS_MATERIAL};

/// How many of the winner's own moves may pass before the point of a line shows.
const PATIENCE: usize = 3;
/// The engine at hand has to agree that the move cost at least this much winning chances. Without
/// that, a slower engine called it a blunder for reasons this one cannot see, so it stays silent.
const MUST_COST: f64 = 0.15;
/// A gain has to hold up over this many moves at the end of a line.
const LOOK_BACK: usize = 6;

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
}

#[derive(Clone, Debug, Serialize)]
pub struct Claim {
    pub kind: Kind,
    pub text: String,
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
}

/// A pattern found in a line, before it is put into words.
struct Found {
    kind: Kind,
    /// Moves of the line needed to prove it.
    until: usize,
    /// The piece that falls, where it stands before the line starts, and what it is.
    target: Option<(Square, Role)>,
    others: Vec<(Square, Role)>,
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

pub fn name(role: Role) -> &'static str {
    match role {
        Role::Pawn => "pawn",
        Role::Knight => "knight",
        Role::Bishop => "bishop",
        Role::Rook => "rook",
        Role::Queen => "queen",
        Role::King => "king",
    }
}

/// Looks for one simple reason why the side to move at the start of the line comes out ahead.
/// `landed` is what the other side took on the move before.
fn reason(line: &Line, landed: i32) -> Option<Found> {
    let start = &line.stops[0];
    let first = *line.moves.first()?;
    if line.mates() {
        // An odd number of moves means the side that started gave the mate.
        if line.moves.len().is_multiple_of(2) {
            return None;
        }
        let last = line.moves.len() - 1;
        let back = tactics::is_back_rank_mate(&line.stops[last], line.moves[last])
            && walled_in(&line.stops[last + 1]);
        return Some(Found {
            kind: if back { Kind::BackRankMate } else { Kind::Mate },
            until: line.moves.len(),
            target: None,
            others: Vec::new(),
        });
    }
    hanging(start, first, landed)
        .or_else(|| fork(line))
        .or_else(|| skewer(line))
        .or_else(|| discovered(line))
        .or_else(|| pin(line))
        .or_else(|| trapped(line))
        .or_else(|| removed_defender(line))
        .or_else(|| promotion(line))
}

/// Whether a gain is big enough to talk about. A knight or bishop that only comes out as a point or
/// two is too close to call.
fn worth_saying(found: &Found, gained: i32) -> bool {
    match found.target {
        None => true,
        Some((_, Role::Knight | Role::Bishop)) => gained >= 3,
        Some(_) => gained >= WINS_MATERIAL,
    }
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
        return Some(Found {
            kind: Kind::HangingPiece,
            until: 1,
            target,
            others: Vec::new(),
        });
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
    Some(Found {
        kind: Kind::PinnedDefender,
        until: 1,
        target,
        others: vec![(sq, role_at(&next, sq)?)],
    })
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
    Some(Found {
        kind: Kind::Fork,
        until: until + 1,
        target: Some((prize, role_at(after, prize)?)),
        others: others
            .filter_map(|&sq| Some((sq, role_at(after, sq)?)))
            .collect(),
    })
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
    Some(Found {
        kind: Kind::Skewer,
        until: until + 1,
        target: Some((prize, role_at(after, prize)?)),
        others: Vec::new(),
    })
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
    Some(Found {
        kind: Kind::DiscoveredAttack,
        until: until + 1,
        target: Some((prize, role_at(after, prize)?)),
        others: vec![(slider, role_at(after, slider)?)],
    })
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
    Some(Found {
        kind: Kind::Pin,
        until: until + 1,
        target: Some((prize, role_at(after, prize)?)),
        others: Vec::new(),
    })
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
    (attacked && was_safe && now_falls && no_way_out(after, home)).then(|| Found {
        kind,
        until: until + 1,
        target: Some((home, role)),
        others: Vec::new(),
    })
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
    Some(Found {
        kind: Kind::RemovedDefender,
        until: until + 1,
        target: Some((prize, role_at(after, prize)?)),
        others: vec![(first.to(), guard)],
    })
}

fn promotion(line: &Line) -> Option<Found> {
    let mut own = line.moves.iter().enumerate().step_by(2).take(PATIENCE);
    let (at, m) = own.find(|(_, m)| m.is_promotion())?;
    if line.moves.get(at + 1)?.to() == m.to() {
        return None;
    }
    // Walk back to where the pawn stood when the line began.
    let earlier = line.moves[..at].iter().rev().skip(1).step_by(2);
    let home = earlier.fold(m.from()?, |sq, step| match step.from() {
        Some(from) if step.to() == sq => from,
        _ => sq,
    });
    Some(Found {
        kind: Kind::Promotion,
        until: at + 1,
        target: Some((home, Role::Pawn)),
        others: Vec::new(),
    })
}

/// "the rook on a1", "your rook on a1" or "their rook on a1".
fn piece(whose: &str, (sq, role): (Square, Role)) -> String {
    format!("{whose} {} on {sq}", name(role))
}

/// How many of the winner's moves a mating line takes.
fn moves_to_mate(found: &Found) -> usize {
    found.until.div_ceil(2)
}

/// What the piece brings in once everything is counted: "wins it", or what it costs to win it.
fn prize(target: Role, gained: i32) -> String {
    let worth = i32::from(value(target));
    match (target, worth - gained) {
        (_, ..=0) => format!("wins the {}", name(target)),
        (Role::Rook | Role::Queen, _) => {
            format!("wins the {} for less than it is worth", name(target))
        }
        _ => "wins material".into(),
    }
}

/// Why the piece that fell could be taken, when that was not so before the move.
fn exposure(pos: &Chess, played: Move, after: &Chess, taker: Move) -> Option<String> {
    let us = pos.turn();
    let (from, to, sq) = (played.from()?, played.to(), taker.to());
    let (old, new) = (pos.board(), after.board());
    let mover = name(played.role());
    let target = name(new.role_at(sq)?);
    let attacker = taker.from()?;
    let guards = |board: &shakmaty::Board| board.attacks_to(sq, us, board.occupied());
    if guards(old).contains(from) && !guards(new).contains(to) {
        return Some(format!("The {mover} was protecting your {target} on {sq}"));
    }
    if attacks::between(attacker, sq).contains(from) {
        return Some(format!(
            "Moving the {mover} opened the way to your {target} on {sq}"
        ));
    }
    let lost = guards(old) & !guards(new) & !Bitboard::from_square(from);
    let blocked = lost
        .into_iter()
        .find(|&guard| attacks::between(guard, sq).contains(to))?;
    let guard = name(new.role_at(blocked)?);
    Some(format!(
        "The {mover} now stands between your {target} on {sq} and the {guard} that was protecting it"
    ))
}

fn unprotected(pos: &Chess, sq: Square, owner: Color) -> bool {
    let board = pos.board();
    board.attacks_to(sq, owner, board.occupied()).is_empty()
}

fn say_wrong(pos: &Chess, played: Move, line: &Line, found: &Found, gained: i32) -> String {
    let after = &line.stops[0];
    let us = pos.turn();
    let first = line.moves[0];
    let san = &line.sans(1)[0];
    let count = moves_to_mate(found);
    let fallen = found.target.map(|t| piece("your", t)).unwrap_or_default();
    let wins = found.target.map(|(_, role)| prize(role, gained));
    let wins = wins.unwrap_or_default();
    match found.kind {
        Kind::BackRankMate if count == 1 => format!(
            "This allows {san}, checkmate on the back rank. Your king had no square to escape to."
        ),
        Kind::Mate if count == 1 => format!("This allows {san}, which is checkmate."),
        Kind::BackRankMate => format!(
            "This allows checkmate on the back rank in {count} moves, starting with {san}. Your \
             king has no square to escape to."
        ),
        Kind::Mate => format!("This allows checkmate in {count} moves, starting with {san}."),
        Kind::HangingPiece => {
            let (sq, role) = found.target.expect("something hangs");
            let loose = unprotected(after, sq, us);
            if sq == played.to() {
                if played.is_capture() {
                    return format!("Taking on {sq} costs too much: {san} takes back and {wins}.");
                }
                let why = if loose {
                    "Nothing protects it there".to_string()
                } else if value(first.role()) < value(role) {
                    let taker = name(first.role());
                    format!("It is protected, but the {taker} is worth less")
                } else {
                    "It is attacked more often than it is protected".to_string()
                };
                return format!(
                    "This puts your {} on a square where it can be taken: {san} {wins}. {why}.",
                    name(role)
                );
            }
            let threatened = match tactics::passed(pos) {
                Some(p) => tactics::winnable(&p)
                    .iter()
                    .any(|&(s, gain)| s == sq && gain >= WINS_MATERIAL),
                None => tactics::static_gain(pos.board(), sq, !us) >= WINS_MATERIAL,
            };
            if threatened {
                return format!(
                    "Your {} on {sq} was already under attack, and it still is: {san} {wins}.",
                    name(role)
                );
            }
            match exposure(pos, played, after, first) {
                Some(why) => format!("{why}. Now {san} {wins}."),
                None => format!("Now {fallen} can be taken: {san} {wins}."),
            }
        }
        Kind::PinnedDefender => format!(
            "Now {san} {wins}. {} looks protected, but your {} cannot take back because it is \
             pinned to your king.",
            capital(&fallen),
            name(found.others[0].1)
        ),
        Kind::Fork => {
            let others: Vec<String> = found
                .others
                .iter()
                .map(|&o| fork_target("your", o))
                .collect();
            let all = [others, vec![fallen]].concat();
            format!(
                "This allows {san}, a fork. One {} attacks {}, and it {wins}.",
                name(first.promotion().unwrap_or(first.role())),
                list(&all)
            )
        }
        Kind::Skewer => format!(
            "This allows {san}. The check forces your king aside, and {fallen} behind it falls. \
             That {wins}."
        ),
        Kind::DiscoveredAttack => format!(
            "This allows {san}, which uncovers an attack by the {} on {fallen}. That {wins}.",
            name(found.others[0].1)
        ),
        Kind::Pin => format!(
            "This allows {san}, which pins {fallen} to your king. It cannot get away, and that \
             {wins}."
        ),
        Kind::TrappedPiece => {
            format!("This allows {san}, and {fallen} has no safe square left. That {wins}.")
        }
        Kind::RemovedDefender => format!(
            "This allows {san}, which takes the {} that was protecting {fallen}. That {wins}.",
            name(found.others[0].1)
        ),
        Kind::Stalemate => unreachable!("said without a line"),
        Kind::Promotion => format!(
            "This lets the pawn on {} go through and become a {}.",
            found.target.expect("a pawn").0,
            becomes(line, found)
        ),
    }
}

fn say_missed(pos: &Chess, line: &Line, found: &Found, gained: i32) -> String {
    let first = line.moves[0];
    let san = &line.sans(1)[0];
    let count = moves_to_mate(found);
    let fallen = found.target.map(|t| piece("the", t)).unwrap_or_default();
    let wins = found.target.map(|(_, role)| prize(role, gained));
    let wins = wins.unwrap_or_default();
    match found.kind {
        Kind::BackRankMate if count == 1 => format!("You had {san}, checkmate on the back rank."),
        Kind::Mate if count == 1 => format!("You had {san}, which is checkmate."),
        Kind::BackRankMate => {
            format!("You had checkmate on the back rank in {count} moves, starting with {san}.")
        }
        Kind::Mate => format!("You had checkmate in {count} moves, starting with {san}."),
        Kind::HangingPiece => {
            let (sq, _) = found.target.expect("something hangs");
            let why = if unprotected(pos, sq, !pos.turn()) {
                " Nothing was protecting it."
            } else {
                ""
            };
            format!("You could have taken {fallen}: {san} {wins}.{why}")
        }
        Kind::PinnedDefender => format!(
            "You could have played {san}, which {wins}. The {} could not take back because it was \
             pinned to the king.",
            name(found.others[0].1)
        ),
        Kind::Fork => {
            let others: Vec<String> = found
                .others
                .iter()
                .map(|&o| fork_target("the", o))
                .collect();
            let all = [others, vec![fallen]].concat();
            format!(
                "You had {san}, a fork. One {} attacks {}, and it {wins}.",
                name(first.promotion().unwrap_or(first.role())),
                list(&all)
            )
        }
        Kind::Skewer => format!(
            "You had {san}. The check forces the king aside, and {fallen} behind it falls. That \
             {wins}."
        ),
        Kind::DiscoveredAttack => format!(
            "You had {san}, which uncovers an attack by the {} on {fallen}. That {wins}.",
            name(found.others[0].1)
        ),
        Kind::Pin => format!(
            "You had {san}, which pins {fallen} to the king. It cannot get away, and that {wins}."
        ),
        Kind::TrappedPiece => {
            format!("You had {san}, and {fallen} has no safe square left. That {wins}.")
        }
        Kind::RemovedDefender => format!(
            "You had {san}, which takes the {} that was protecting {fallen}. That {wins}.",
            name(found.others[0].1)
        ),
        Kind::Stalemate => unreachable!("said without a line"),
        Kind::Promotion => format!(
            "You could have pushed the pawn on {} through to become a {}, starting with {san}.",
            found.target.expect("a pawn").0,
            becomes(line, found)
        ),
    }
}

/// What the pawn turns into at the end of a promotion line.
fn becomes(line: &Line, found: &Found) -> &'static str {
    let role = line.moves[found.until - 1].promotion();
    name(role.unwrap_or(Role::Queen))
}

fn fork_target(whose: &str, (sq, role): (Square, Role)) -> String {
    if role == Role::King {
        format!("{whose} king")
    } else {
        piece(whose, (sq, role))
    }
}

fn list(items: &[String]) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [most @ .., last] => format!("{} and {last}", most.join(", ")),
    }
}

fn capital(text: &str) -> String {
    let mut letters = text.chars();
    letters
        .next()
        .map_or(String::new(), |c| c.to_uppercase().chain(letters).collect())
}

/// Why the engine's move deals with a piece that was left to be taken.
fn cure(pos: &Chess, best: Move, target: (Square, Role), san: &str) -> Option<String> {
    let (sq, role) = target;
    let us = pos.turn();
    let mut next = pos.clone();
    next.play_unchecked(best);
    let still_falls = |at: Square, landed: i32| {
        tactics::winnable(&next)
            .iter()
            .any(|&(s, gain)| s == at && gain - landed >= WINS_MATERIAL)
    };
    if best.from() == Some(sq) && !best.is_castle() {
        let safe = !still_falls(best.to(), tactics::captured(best));
        return safe.then(|| format!("{san} moves the {} to safety.", name(role)));
    }
    if role_at(&next, sq) != Some(role) || still_falls(sq, 0) {
        return None;
    }
    let guards = |p: &Chess| p.board().attacks_to(sq, us, p.board().occupied());
    let fresh = guards(&next) & !guards(pos);
    (!fresh.is_empty() && !next.is_check())
        .then(|| format!("{san} protects the {} on {sq}.", name(role)))
}

fn claim(line: &Line, found: &Found, text: String) -> Claim {
    let first = line.moves[0];
    let mut squares: Vec<Square> = vec![first.to()];
    squares.extend(found.target.iter().chain(&found.others).map(|&(sq, _)| sq));
    squares.dedup();
    Claim {
        kind: found.kind,
        text,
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
            line: Vec::new(),
            squares: vec![king.to_string()],
        });
    }

    if let (Some(before), Some(after)) = (question.before, question.after)
        && before - after < MUST_COST
    {
        return Some(answer);
    }

    // A loss only counts against the move if the best line would have avoided it.
    if !best_is_mated && let Some(found) = reason(&reply, tactics::captured(played)) {
        let lost = reply.secured(!us, &found).map_or(0, |b| b + now);
        let avoidable = match best.settled(us) {
            Some(b) => b - now + lost,
            None if best.moves.is_empty() || best_mates => lost,
            None => 0,
        };
        if found.target.is_none() || worth_saying(&found, lost) && avoidable >= WINS_MATERIAL {
            let text = say_wrong(&pos, played, &reply, &found, lost);
            if let (Some(target), Some(&m), Some(san)) =
                (found.target, best.moves.first(), &answer.best)
                && target.0 != played.to()
                && found.kind == Kind::HangingPiece
            {
                answer.cure = cure(&pos, m, target, san);
            }
            answer.wrong = Some(claim(&reply, &found, text));
        }
    }

    // A win only counts as missed if the move played did not keep it.
    if !still_mates && let Some(found) = reason(&best, 0) {
        let gained = best.secured(us, &found).map_or(0, |b| b - now);
        let kept = reply.settled(us).map_or(0, |b| (b - now).max(0));
        let missed = worth_saying(&found, gained) && gained - kept >= WINS_MATERIAL;
        if found.target.is_none() || missed {
            let text = say_missed(&pos, &best, &found, gained);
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

    fn ask(fen: &str, played: &str, best: &str, reply: &str) -> Answer {
        let words = |text: &str| text.split_whitespace().map(String::from).collect();
        explain(&Question {
            fen: fen.into(),
            played: played.into(),
            best: words(best),
            reply: words(reply),
            before: None,
            after: None,
        })
        .unwrap()
    }

    fn wrong(fen: &str, played: &str, reply: &str) -> Option<(Kind, String)> {
        ask(fen, played, "", reply).wrong.map(|c| (c.kind, c.text))
    }

    #[test]
    fn a_fork_has_to_win_something() {
        // Real games, from the Lichess puzzle database.
        let fen = "6N1/8/p1b3p1/Pp3kP1/2p2P2/P3K3/8/8 b - - 8 52";
        let (kind, text) = wrong(fen, "c4c3", "g8e7 f5e6 e7c6").unwrap();
        assert_eq!(kind, Kind::Fork);
        assert_eq!(
            text,
            "This allows Ne7+, a fork. One knight attacks your king and your bishop on c6, and it \
             wins the bishop."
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
        assert!(
            opened
                .1
                .starts_with("Moving the pawn opened the way to your rook on a1")
        );
        let guard = "4k3/6b1/8/8/3N4/8/3Q3P/4K3 w - - 0 1";
        let guard = wrong(guard, "d2h6", "g7d4 e1e2").unwrap();
        assert!(
            guard
                .1
                .starts_with("The queen was protecting your knight on d4")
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
        let (kind, text) = wrong(fen, "a8a2", "c7c8n e7e6").unwrap();
        assert_eq!(kind, Kind::Promotion);
        assert!(text.ends_with("become a knight."), "{text}");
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
        assert!(missed.text.contains("Nothing was protecting it"));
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
    fn stays_silent_when_its_own_engine_sees_no_blunder() {
        let question = |after: f64| Question {
            fen: "6N1/8/p1b3p1/Pp3kP1/2p2P2/P3K3/8/8 b - - 8 52".into(),
            played: "c4c3".into(),
            best: Vec::new(),
            reply: ["g8e7", "f5e6", "e7c6"].map(String::from).to_vec(),
            before: Some(0.5),
            after: Some(after),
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
