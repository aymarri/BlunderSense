//! What the browser app asks for, as JSON in and JSON out.
//!
//! The app has no chess rules or model code of its own. Reading games, judging decisions, legal
//! moves and explanations all happen here, in the same code the studies used.

use serde::{Deserialize, Serialize};
use shakmaty::{CastlingMode, Chess, Position, fen::Fen, san::SanPlus};

use crate::explain::{self, Answer, Kind, Question};
use crate::fen_of;
use crate::game::{Bare, Options, Row, heading, player_id, speed};
use crate::judge::{self, Judge};
use crate::ratings::{chess_com_speed, on_lichess};
use crate::score::Scale;
use crate::split::{self, Kept, annotated_games};
use crate::themes::{self, WAYS};
use crate::{bare_game, parse_game, replay_game};

/// A blunder throws away at least this much winning chances. Same as in data.py.
pub const BLUNDER: f32 = 0.20;

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "lowercase")]
enum Request {
    /// Every decision `player` made in these games where a blunder was possible.
    Games {
        player: String,
        pgn: String,
    },
    /// The games in `pgn` that have no engine scores yet, as moves for an engine.
    Bare {
        pgn: String,
    },
    /// Every move of the game in `pgn`, for looking through it.
    Replay {
        pgn: String,
    },
    /// Every legal move, with the position it leads to.
    Moves {
        fen: String,
    },
    Explain(Question),
}

/// The app's own engine finds slightly other blunders than Lichess, which changes how likely one is.
/// This is added to the log odds z of the model:
/// `a + b * z + c * (rating - 1500) / 400 + d * bullet + e * max(0, 1 - seconds left / 30)`.
/// Learned and tested in reports/own-scores.
pub const OWN_CHANGE: [f64; 5] = [-0.113, -0.032, -0.039, 0.089, -0.233];

/// Chance of a blunder for a typical player, whoever scored the game.
fn chance(judge: &Judge, row: &Row) -> f64 {
    let chance = judge.chance(row);
    if row.own_scores {
        corrected(chance, row)
    } else {
        chance
    }
}

fn corrected(chance: f64, row: &Row) -> f64 {
    let [a, b, c, d, e] = OWN_CHANGE;
    let z = (chance / (1.0 - chance)).ln();
    let rating = (f64::from(row.mover_rating) - 1500.0) / 400.0;
    let bullet = f64::from(u8::from(speed(row.base_s, row.inc_s) == "bullet"));
    let hurry = (1.0 - f64::from(row.clock_s) / 30.0).max(0.0);
    let changed = z + a + b * z + c * rating + d * bullet + e * hurry;
    1.0 / (1.0 + (-changed).exp())
}

/// The two themes that passed stage 5, in the order of `Judge::habits`.
const HABITS: [&str; judge::HABITS] = ["bad square", "wrong capture"];

/// For a blunder: how likely each habit was in this position, and whether it happened.
type Habits = [(f64, bool); judge::HABITS];

fn habits(judge: &Judge, row: &Row) -> Option<Habits> {
    let chances = judge.habits(row)?;
    let mut after = row.pos.clone();
    after.play_unchecked(row.chosen);
    let ways = themes::ways(&row.pos, row.chosen, &after);
    Some(std::array::from_fn(|i| {
        let bit = WAYS.iter().position(|w| *w == HABITS[i]);
        let bit = bit.expect("the names are the same as in themes.rs");
        (chances[i], ways >> bit & 1 == 1)
    }))
}

#[derive(Serialize)]
struct Decision {
    game: String,
    date: u32,
    ply: u16,
    white: bool,
    rating: u16,
    /// What that rating means on Lichess, for games from chess.com.
    #[serde(skip_serializing_if = "Option::is_none")]
    strength: Option<u16>,
    /// Nobody knows what that rating means for the model, so `chance` means nothing.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    apart: bool,
    speed: &'static str,
    clock: u16,
    /// Winning chances before the move, and how much of them the move threw away.
    before: f32,
    lost: f32,
    /// Chance that a typical player of this rating blunders here.
    chance: f64,
    blunder: bool,
    /// 0 for the first ten moves, 2 for endgames, 1 for everything between.
    phase: u8,
    /// The scores come from the app's own engine.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    own: bool,
    /// The opponent went wrong with their last move (1), or with the one before (2).
    #[serde(skip_serializing_if = "Option::is_none")]
    gift: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    habits: Option<Habits>,
    /// Only blunders are ever looked at again.
    #[serde(skip_serializing_if = "Option::is_none")]
    fen: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    played: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    san: Option<String>,
}

#[derive(Default, Serialize)]
struct Games {
    /// Games that had engine scores and clocks, and gave at least one decision.
    games: usize,
    decisions: Vec<Decision>,
}

#[derive(Serialize)]
struct Legal {
    uci: String,
    san: String,
    fen: String,
    check: bool,
    /// Checkmate, stalemate or not enough pieces left.
    over: bool,
}

const TEN_MOVES: u16 = 20;
/// Lichess draws the same line: this many pieces, not counting kings and pawns.
const ENDGAME: usize = 6;

fn phase(ply: u16, pos: &Chess) -> u8 {
    let board = pos.board();
    let pieces = board.occupied() ^ board.pawns() ^ board.kings();
    match pieces.count() {
        0..=ENDGAME => 2,
        _ if ply < TEN_MOVES => 0,
        _ => 1,
    }
}

/// The opponent's move lost so much that reports/when counts it as a mistake.
const MISTAKE: f32 = 0.1;

fn games(judge: &Judge, player: &str, pgn: &str) -> Games {
    let me = player_id(player.trim().to_ascii_lowercase().as_bytes());
    let options = Options {
        scale: Scale::ByDate,
        ..Options::default()
    };
    let mut found = Games::default();
    let read = annotated_games(pgn.as_bytes(), |game| {
        let rows = parse_game(game, &options);
        let before = found.decisions.len();
        // Whether the opponent had gone wrong before the player's last decision, and which that was.
        let mut last = (0, false);
        for mut row in rows {
            let mut kind = speed(row.base_s, row.inc_s);
            let usable = matches!(kind, "bullet" | "blitz" | "rapid");
            if row.mover_id != me {
                continue;
            }
            let wrong = row.prev_opp_drop >= MISTAKE;
            let gift = match std::mem::replace(&mut last, (row.ply, wrong)) {
                _ if wrong => Some(1),
                (ply, true) if ply + 2 == row.ply => Some(2),
                _ => None,
            };
            if !usable || row.win_before < BLUNDER {
                continue;
            }
            let blunder = row.after_drop >= BLUNDER;
            let rating = row.mover_rating;
            let mut strength = None;
            if row.chess_com {
                kind = chess_com_speed(row.base_s, row.inc_s);
                strength = on_lichess(rating, kind);
                row.mover_rating = strength.unwrap_or(rating);
                row.opp_rating = on_lichess(row.opp_rating, kind).unwrap_or(row.opp_rating);
            }
            found.decisions.push(Decision {
                chance: chance(judge, &row),
                habits: blunder.then(|| habits(judge, &row)).flatten(),
                game: row.game_id,
                date: row.date,
                ply: row.ply,
                white: row.white_to_move,
                rating,
                strength,
                apart: row.chess_com && strength.is_none(),
                speed: kind,
                clock: row.clock_s,
                before: row.win_before,
                lost: row.after_drop,
                blunder,
                phase: phase(row.ply, &row.pos),
                own: row.own_scores,
                gift,
                fen: blunder.then(|| fen_of(&row.pos)),
                played: blunder.then(|| row.chosen.to_uci(CastlingMode::Standard).to_string()),
                san: blunder.then(|| SanPlus::from_move(row.pos, row.chosen).to_string()),
            });
        }
        found.games += usize::from(found.decisions.len() > before);
        true
    });
    read.expect("reading from memory cannot fail");
    found
}

fn bare(pgn: &str) -> Vec<Bare> {
    let mut found = Vec::new();
    let read = split::games(pgn.as_bytes(), Kept::Unscored, |game| {
        let speed = heading(game).map(|(_, speed)| speed);
        if matches!(speed, Some("bullet" | "blitz" | "rapid")) {
            found.extend(bare_game(game));
        }
        true
    });
    read.expect("reading from memory cannot fail");
    found
}

fn moves(fen: &str) -> Option<Vec<Legal>> {
    let pos: Chess = fen
        .parse::<Fen>()
        .ok()?
        .into_position(CastlingMode::Standard)
        .ok()?;
    let all = pos.legal_moves();
    let list = all.iter().map(|&m| {
        let mut next = pos.clone();
        next.play_unchecked(m);
        Legal {
            uci: m.to_uci(CastlingMode::Standard).to_string(),
            san: SanPlus::from_move(pos.clone(), m).to_string(),
            fen: fen_of(&next),
            check: next.is_check(),
            over: next.is_game_over(),
        }
    });
    Some(list.collect())
}

/// Too often wrong in reports/explanations, or too rare to know. So the app keeps quiet instead.
const SWITCHED_OFF: [Kind; 5] = [
    Kind::Promotion,
    Kind::PawnEnding,
    Kind::Perpetual,
    Kind::DiscoveredAttack,
    Kind::Skewer,
];

fn explain(question: &Question) -> Option<Answer> {
    let mut answer = explain::explain(question)?;
    for claim in [&mut answer.wrong, &mut answer.missed] {
        claim.take_if(|c| SWITCHED_OFF.contains(&c.kind));
    }
    if answer.wrong.is_none() {
        // It is about what went wrong, so it makes no sense on its own.
        answer.cure = None;
    }
    Some(answer)
}

/// Answers one request. Anything that makes no sense gives `null`.
pub fn answer(judge: Option<&Judge>, request: &str) -> String {
    let json = match (serde_json::from_str(request), judge) {
        (Ok(Request::Games { player, pgn }), Some(judge)) => {
            serde_json::to_string(&games(judge, &player, &pgn))
        }
        (Ok(Request::Bare { pgn }), _) => serde_json::to_string(&bare(&pgn)),
        (Ok(Request::Replay { pgn }), _) => serde_json::to_string(&replay_game(pgn.as_bytes())),
        (Ok(Request::Moves { fen }), _) => serde_json::to_string(&moves(&fen)),
        (Ok(Request::Explain(question)), _) => serde_json::to_string(&explain(&question)),
        _ => Ok("null".into()),
    };
    json.expect("plain data always serialises")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn ask(request: Value) -> Value {
        serde_json::from_str(&answer(None, &request.to_string())).unwrap()
    }

    #[test]
    fn the_corrections_are_those_of_the_study() {
        let study = include_str!("../../reports/own-scores/model-2-unasked.json");
        let found: Value = serde_json::from_str(study).unwrap();
        let change = found["change"].as_array().unwrap();
        assert_eq!(change.len(), OWN_CHANGE.len());
        for (learned, here) in change.iter().zip(OWN_CHANGE) {
            assert!((learned.as_f64().unwrap() - here).abs() < 0.000_51);
        }
    }

    #[test]
    fn corrects_bullet_and_hurry_in_their_own_way() {
        let pgn = include_str!("../tests/data/sample.pgn");
        let options = Options {
            min_ply: 0,
            ..Options::default()
        };
        let mut rows = Vec::new();
        annotated_games(pgn.as_bytes(), |game| {
            rows.extend(parse_game(game, &options));
            true
        })
        .unwrap();
        let mut row = rows.swap_remove(0);
        // The numbers are from `correct` in blundersense/own.py.
        for (base, left, rating, expected) in [
            (60, 45, 1900, 0.100660),
            (300, 100, 1100, 0.099668),
            (60, 6, 1500, 0.088079),
        ] {
            (row.base_s, row.inc_s, row.clock_s, row.mover_rating) = (base, 0, left, rating);
            assert!((corrected(0.1, &row) - expected).abs() < 1e-6);
        }
    }

    #[test]
    fn lists_legal_moves_with_their_positions() {
        let start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        let found = ask(serde_json::json!({"do": "moves", "fen": start}));
        let list = found.as_array().unwrap();
        assert_eq!(list.len(), 20);
        let e4 = list.iter().find(|m| m["uci"] == "e2e4").unwrap();
        assert_eq!(e4["san"], "e4");
        assert!(e4["fen"].as_str().unwrap().contains(" b KQkq "));
    }

    #[test]
    fn lists_games_that_still_need_scores() {
        let pgn = include_str!("../tests/data/sample.pgn");
        let ids = |pgn: &str| -> Vec<Value> {
            let found = ask(serde_json::json!({"do": "bare", "pgn": pgn}));
            found.as_array().unwrap().clone()
        };
        assert_eq!(ids(pgn).len(), 1, "one game in there has no scores");
        let found = ids(&without(pgn, "[%eval "));
        let game = found.iter().find(|g| g["id"] == "aaaaaaaa").unwrap();
        assert_eq!(game["moves"].as_array().unwrap().len(), 7);
        assert_eq!(game["moves"][0], "e2e4");
        assert_eq!(game["over"], true, "it ended in checkmate");
        assert!(found.iter().all(|g| g["id"] != "bbbbbbbb"), "casual game");
    }

    #[test]
    fn replays_a_game_with_its_winning_chances() {
        let pgn = include_str!("../tests/data/sample.pgn");
        let found = ask(serde_json::json!({"do": "replay", "pgn": pgn}));
        let steps = found.as_array().unwrap();
        assert_eq!(steps.len(), 7);
        assert_eq!(
            (&steps[0]["san"], &steps[0]["uci"]),
            (&"e4".into(), &"e2e4".into())
        );
        assert!(steps[0]["fen"].as_str().unwrap().contains(" b KQkq "));
        assert_eq!(steps[6]["win"], 1.0, "White gave checkmate");
        let bare = without(pgn, "[%eval ");
        let found = ask(serde_json::json!({"do": "replay", "pgn": bare}));
        assert_eq!(found[0]["win"], Value::Null);
        assert_eq!(found[6]["win"], 1.0);
        assert_eq!(
            ask(serde_json::json!({"do": "replay", "pgn": "no game"})),
            Value::Null
        );
    }

    #[test]
    fn knows_openings_and_endgames() {
        let at = |fen: &str| -> Chess {
            fen.parse::<Fen>()
                .unwrap()
                .into_position(CastlingMode::Standard)
                .unwrap()
        };
        let start = at("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
        assert_eq!((phase(12, &start), phase(30, &start)), (0, 1));
        let rooks = at("2r1r1k1/ppp2ppp/8/8/8/8/PPP2PPP/2R1R1K1 w - - 0 25");
        assert_eq!(phase(50, &rooks), 2);
    }

    /// Cuts every command that starts like this out of the comments.
    fn without(pgn: &str, start: &str) -> String {
        let mut parts = pgn.split(start);
        let first = parts.next().unwrap().to_string();
        parts.fold(first, |all, part| all + part.split_once(']').unwrap().1)
    }

    #[test]
    fn castling_is_written_the_way_engines_write_it() {
        let fen = "4k3/8/8/8/8/8/8/4K2R w K - 0 1";
        let found = ask(serde_json::json!({"do": "moves", "fen": fen}));
        let castle = found.as_array().unwrap().iter().find(|m| m["san"] == "O-O");
        assert_eq!(castle.unwrap()["uci"], "e1g1");
    }

    #[test]
    fn explains_through_the_same_door() {
        let found = ask(serde_json::json!({
            "do": "explain", "fen": "2k5/8/1Q6/1K6/8/8/8/8 w - - 6 92", "played": "b5c6",
        }));
        assert_eq!(found["wrong"]["kind"], "stalemate");
    }

    #[test]
    fn keeps_quiet_about_promotions() {
        let mut question = serde_json::json!({
            "fen": "4k3/8/8/8/8/p6P/8/4K3 w - - 0 1", "played": "h3h4",
            "reply": ["a3a2", "h4h5", "a2a1q", "e1e2"],
        });
        let studied: Value =
            serde_json::from_str(&explain::explain_json(&question.to_string())).unwrap();
        assert_eq!(studied["wrong"]["kind"], "promotion");
        question["do"] = "explain".into();
        let shown = ask(question);
        assert_eq!(shown["played"], "h4");
        assert_eq!(shown["wrong"], Value::Null);
    }

    #[test]
    fn nonsense_is_answered_with_null() {
        assert_eq!(ask(serde_json::json!({"do": "dance"})), Value::Null);
        assert_eq!(
            ask(serde_json::json!({"do": "moves", "fen": "x"})),
            Value::Null
        );
        assert_eq!(answer(None, "{"), "null");
    }
}
