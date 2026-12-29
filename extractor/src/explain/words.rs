//! Puts what was found into words: one short sentence, and a second one for those who ask why.

use shakmaty::{Chess, Color, Move, Position, Role, Square, attacks, san::SanPlus};

use super::{Found, Kind, Line, balance, only_pawns, role_at, unprotected};
use crate::features::value;
use crate::tactics::{self, WINS_MATERIAL};

type Said = (String, Option<String>);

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

/// "the rook on a1" or "your rook on a1".
fn piece(whose: &str, (sq, role): (Square, Role)) -> String {
    format!("{whose} {} on {sq}", name(role))
}

/// How many of the winner's moves a line takes.
fn count(found: &Found) -> usize {
    found.until.div_ceil(2)
}

/// "in 3 moves", or nothing when the first move does it.
fn in_moves(found: &Found) -> String {
    match count(found) {
        1 => String::new(),
        n => format!(" in {n} moves"),
    }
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

/// What the winner has taken in all, against what was given for it: "a rook for a bishop".
fn haul(before: &Chess, end: &Chess, winner: Color, gained: i32) -> String {
    const ROLES: [Role; 5] = [
        Role::Queen,
        Role::Rook,
        Role::Bishop,
        Role::Knight,
        Role::Pawn,
    ];
    let left = |pos: &Chess, side: Color, role: Role| {
        i32::try_from((pos.board().by_color(side) & pos.board().by_role(role)).count())
            .expect("at most 64")
    };
    let gone = |side: Color, role: Role| left(before, side, role) - left(end, side, role);
    let (mut taken, mut given) = (Vec::new(), Vec::new());
    for role in ROLES {
        if gone(winner, role) < 0 || gone(!winner, role) < 0 {
            return "material".into();
        }
        match gone(!winner, role) - gone(winner, role) {
            0 => {}
            n if n > 0 => taken.push((role, n)),
            n => given.push((role, -n)),
        }
    }
    let pieces: i32 = taken.iter().chain(&given).map(|&(_, n)| n).sum();
    // The end of the line may give a little back, and then the list would promise too much.
    if taken.is_empty() || pieces > 3 || balance(end, winner) - balance(before, winner) > gained {
        return "material".into();
    }
    let say = |some: &[(Role, i32)]| {
        let words = some.iter().map(|&(role, n)| match n {
            1 => format!("a {}", name(role)),
            2 => format!("two {}s", name(role)),
            _ => format!("three {}s", name(role)),
        });
        list(&words.collect::<Vec<_>>())
    };
    if given.is_empty() {
        say(&taken)
    } else {
        format!("{} for {}", say(&taken), say(&given))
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
        return Some(format!("The {mover} was protecting your {target} on {sq}."));
    }
    if attacks::between(attacker, sq).contains(from) {
        return Some(format!(
            "Moving the {mover} opened the way to your {target} on {sq}."
        ));
    }
    let lost = guards(old) & !guards(new) & !shakmaty::Bitboard::from_square(from);
    let blocked = lost
        .into_iter()
        .find(|&guard| attacks::between(guard, sq).contains(to))?;
    let guard = name(new.role_at(blocked)?);
    Some(format!(
        "The {mover} now stands between your {target} on {sq} and the {guard} that was protecting \
         it."
    ))
}

/// What the move allowed.
pub(super) fn wrong(pos: &Chess, played: Move, line: &Line, found: &Found, gained: i32) -> Said {
    let after = &line.stops[0];
    let us = pos.turn();
    let first = line.moves[0];
    let san = &line.sans(1)[0];
    let fallen = found.target.map(|t| piece("your", t)).unwrap_or_default();
    let wins = found.target.map(|(_, role)| prize(role, gained));
    let wins = wins.unwrap_or_default();
    let haul = || haul(pos, &line.stops[found.until], !us, gained);
    let other = || name(found.others[0].1);
    let (text, detail) = match found.kind {
        Kind::BackRankMate if count(found) == 1 => (
            format!("This allows {san}, checkmate on the back rank."),
            "Your king had no square to escape to.".into(),
        ),
        Kind::Mate if count(found) == 1 => {
            return (format!("This allows {san}, which is checkmate."), None);
        }
        Kind::BackRankMate => (
            format!("This allows checkmate on the back rank{}.", in_moves(found)),
            format!("It starts with {san}. Your king has no square to escape to."),
        ),
        Kind::Mate => (
            format!("This allows checkmate{}.", in_moves(found)),
            format!("It starts with {san}."),
        ),
        Kind::HangingPiece => return hanging(pos, played, after, first, san, &wins),
        Kind::PinnedDefender => (
            format!("Now {san} {wins}."),
            format!(
                "{} looks protected, but your {} cannot take back because it is pinned to your king.",
                capital(&fallen),
                other()
            ),
        ),
        Kind::Fork => (
            format!("This allows {san}, a fork that {wins}."),
            forked("your", found, first, &fallen),
        ),
        Kind::Skewer => (
            format!("This allows {san}, which {wins}."),
            format!("The check forces your king aside, and {fallen} behind it falls."),
        ),
        Kind::DiscoveredAttack => (
            format!("This allows {san}, a discovered attack that {wins}."),
            format!("It uncovers an attack by the {} on {fallen}.", other()),
        ),
        Kind::Pin => (
            format!("This allows {san}, a pin that {wins}."),
            format!("It pins {fallen} to your king, so it cannot get away."),
        ),
        Kind::TrappedPiece => (
            format!("This allows {san}, and {fallen} is trapped."),
            format!("It has no safe square left, and that {wins}."),
        ),
        Kind::RemovedDefender => (
            format!("This allows {san}, which {wins}."),
            format!("It takes the {} that was protecting {fallen}.", other()),
        ),
        Kind::Promotion => {
            let from = found.target.expect("a pawn").0;
            let text = format!(
                "This lets the pawn on {from} become a {}.",
                becomes(line, found)
            );
            (text, format!("It starts with {san}."))
        }
        Kind::Pawn => {
            let sq = first.to();
            let why = if sq == played.to() && unprotected(after, sq, us) {
                Some("Nothing protects it there.".into())
            } else {
                exposure(pos, played, after, first)
            };
            return (format!("Now {san} wins a pawn."), why);
        }
        Kind::Later if count(found) == 1 => return (format!("Now {san} wins {}.", haul()), None),
        Kind::Later => {
            let text = format!(
                "This allows {san}, which wins {}{}.",
                haul(),
                in_moves(found)
            );
            return (text, None);
        }
        Kind::Threat => (
            format!(
                "This allows {san}, and stopping {} costs too much.",
                threat(found)
            ),
            format!(
                "In the best line it still wins {}{}.",
                haul(),
                in_moves(found)
            ),
        ),
        Kind::PawnEnding => return ending(pos, line, found),
        Kind::Perpetual => (
            "This allows a draw by perpetual check.".into(),
            format!("It starts with {san}, and the checks never end."),
        ),
        Kind::Stalemate => unreachable!("said without a line"),
    };
    (text, Some(detail))
}

fn threat(found: &Found) -> &str {
    found.threat.as_deref().expect("a threat")
}

fn forked(whose: &str, found: &Found, first: Move, fallen: &str) -> String {
    let others = found.others.iter().map(|&(sq, role)| match role {
        Role::King => format!("{whose} king"),
        _ => piece(whose, (sq, role)),
    });
    let all: Vec<String> = others.chain([fallen.to_string()]).collect();
    let role = first.promotion().unwrap_or(first.role());
    format!("One {} attacks {}.", name(role), list(&all))
}

fn hanging(pos: &Chess, played: Move, after: &Chess, first: Move, san: &str, wins: &str) -> Said {
    let us = pos.turn();
    let sq = first.to();
    let role = first.capture().expect("something is taken");
    if sq == played.to() {
        if played.is_capture() {
            let text = format!("Taking on {sq} costs too much: {san} takes back and {wins}.");
            return (text, None);
        }
        let why = if unprotected(after, sq, us) {
            "Nothing protects it there.".to_string()
        } else if value(first.role()) < value(role) {
            let taker = name(first.role());
            format!("It is protected, but the {taker} is worth less.")
        } else {
            "It is attacked more often than it is protected.".to_string()
        };
        let text = format!("Your {} can be taken there: {san} {wins}.", name(role));
        return (text, Some(why));
    }
    let threatened = match tactics::passed(pos) {
        Some(p) => tactics::winnable(&p)
            .iter()
            .any(|&(s, gain)| s == sq && gain >= WINS_MATERIAL),
        None => tactics::static_gain(pos.board(), sq, !us) >= WINS_MATERIAL,
    };
    let why = if threatened {
        let role = name(role);
        Some(format!(
            "Your {role} on {sq} was already under attack, and it still is."
        ))
    } else {
        exposure(pos, played, after, first)
    };
    (format!("Now {san} {wins}."), why)
}

/// Only kings and pawns are left, or will be after the next moves.
fn ending(pos: &Chess, line: &Line, found: &Found) -> Said {
    let san = &line.sans(1)[0];
    let text = match (only_pawns(pos), found.decided) {
        (true, true) => "This pawn ending is lost now.",
        (true, false) => "This pawn ending was won, and now it is not.",
        (false, true) => "This leads to a pawn ending that is lost.",
        (false, false) => "This leads to a pawn ending that is no longer won.",
    };
    (text.into(), Some(format!("The best answer is {san}.")))
}

/// What the best move would have won.
pub(super) fn missed(pos: &Chess, line: &Line, found: &Found, gained: i32) -> Said {
    let us = pos.turn();
    let first = line.moves[0];
    let san = &line.sans(1)[0];
    let fallen = found.target.map(|t| piece("the", t)).unwrap_or_default();
    let wins = found.target.map(|(_, role)| prize(role, gained));
    let wins = wins.unwrap_or_default();
    let haul = || haul(pos, &line.stops[found.until], us, gained);
    let other = || name(found.others[0].1);
    let (text, detail) = match found.kind {
        Kind::BackRankMate if count(found) == 1 => {
            return (format!("You had {san}, checkmate on the back rank."), None);
        }
        Kind::Mate if count(found) == 1 => {
            return (format!("You had {san}, which is checkmate."), None);
        }
        Kind::BackRankMate => (
            format!("You had checkmate on the back rank{}.", in_moves(found)),
            format!("It starts with {san}."),
        ),
        Kind::Mate => (
            format!("You had checkmate{}.", in_moves(found)),
            format!("It starts with {san}."),
        ),
        Kind::HangingPiece => {
            let sq = first.to();
            let why = unprotected(pos, sq, !us).then(|| "Nothing was protecting it.".to_string());
            return (format!("You could have taken {fallen}: {san} {wins}."), why);
        }
        Kind::PinnedDefender => (
            format!("You had {san}, which {wins}."),
            format!(
                "The {} could not take back because it was pinned to the king.",
                other()
            ),
        ),
        Kind::Fork => (
            format!("You had {san}, a fork that {wins}."),
            forked("the", found, first, &fallen),
        ),
        Kind::Skewer => (
            format!("You had {san}, which {wins}."),
            format!("The check forces the king aside, and {fallen} behind it falls."),
        ),
        Kind::DiscoveredAttack => (
            format!("You had {san}, a discovered attack that {wins}."),
            format!("It uncovers an attack by the {} on {fallen}.", other()),
        ),
        Kind::Pin => (
            format!("You had {san}, a pin that {wins}."),
            format!("It pins {fallen} to the king, so it cannot get away."),
        ),
        Kind::TrappedPiece => (
            format!("You had {san}, and {fallen} is trapped."),
            format!("It has no safe square left, and that {wins}."),
        ),
        Kind::RemovedDefender => (
            format!("You had {san}, which {wins}."),
            format!("It takes the {} that was protecting {fallen}.", other()),
        ),
        Kind::Promotion => {
            let from = found.target.expect("a pawn").0;
            let role = becomes(line, found);
            let text = format!("You could have turned the pawn on {from} into a {role}.");
            (text, format!("It starts with {san}."))
        }
        Kind::Pawn => return (format!("You could have won a pawn with {san}."), None),
        Kind::Later if count(found) == 1 => {
            return (format!("You had {san}, which wins {}.", haul()), None);
        }
        Kind::Later => {
            let text = format!("You had {san}, which wins {}{}.", haul(), in_moves(found));
            return (text, None);
        }
        Kind::Threat => (
            format!(
                "You had {san}, and stopping {} costs too much.",
                threat(found)
            ),
            format!("In the best line it wins {}{}.", haul(), in_moves(found)),
        ),
        Kind::PawnEnding => (
            format!("You had {san}, which leads to a won pawn ending."),
            "Only kings and pawns are left then.".into(),
        ),
        Kind::Perpetual => (
            "You had a draw by perpetual check.".into(),
            format!("It starts with {san}, and the checks never end."),
        ),
        Kind::Stalemate => unreachable!("said without a line"),
    };
    (text, Some(detail))
}

/// What the pawn turns into at the end of a promotion line.
fn becomes(line: &Line, found: &Found) -> &'static str {
    let role = line.moves[found.until - 1].promotion();
    name(role.unwrap_or(Role::Queen))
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

/// What the better move does about it. `first` is the answer that punished the move played.
pub(super) fn cure(pos: &Chess, best: Move, first: Move, found: &Found) -> Option<String> {
    let san = SanPlus::from_move(pos.clone(), best).to_string();
    let mut next = pos.clone();
    next.play_unchecked(best);
    let falls = |sq: Square, landed: i32| {
        tactics::winnable(&next)
            .iter()
            .any(|&(s, gain)| s == sq && gain - landed >= WINS_MATERIAL)
    };
    let from = first.from()?;
    // The piece that punished it is gone.
    if best.is_capture() && best.to() == from && role_at(pos, from) == Some(first.role()) {
        return Some(format!("{san} takes the {}.", name(first.role())));
    }
    if let Some((sq, role)) = found
        .target
        .filter(|&(sq, role)| found.kind == Kind::HangingPiece && role_at(pos, sq) == Some(role))
    {
        if best.from() == Some(sq) && !best.is_castle() {
            let safe = !falls(best.to(), tactics::captured(best));
            return safe.then(|| format!("{san} moves the {} to safety.", name(role)));
        }
        if role_at(&next, sq) == Some(role) && !falls(sq, 0) && !next.is_check() {
            let us = pos.turn();
            let guards = |p: &Chess| p.board().attacks_to(sq, us, p.board().occupied());
            if !(guards(&next) & !guards(pos)).is_empty() {
                return Some(format!("{san} protects the {} on {sq}.", name(role)));
            }
        }
    }
    let still = next.legal_moves().iter().copied().find(|m| {
        m.from() == Some(from) && m.to() == first.to() && m.promotion() == first.promotion()
    });
    match still {
        // In check, everything is impossible for a moment. That is no cure.
        None if next.is_check() => None,
        None if attacks::between(from, first.to()).contains(best.to()) => {
            Some(format!("{san} blocks the way."))
        }
        None => None,
        Some(m) if !m.is_capture() && !m.is_promotion() && !first.is_capture() => {
            let mut then = next.clone();
            then.play_unchecked(m);
            let taken = tactics::winnable(&then)
                .iter()
                .any(|&(sq, gain)| sq == m.to() && gain >= WINS_MATERIAL);
            let answer = SanPlus::from_move(next, m);
            taken.then(|| format!("After {san}, {answer} would lose the {}.", name(m.role())))
        }
        Some(_) => None,
    }
}
