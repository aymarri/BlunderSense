//! Turns Lichess game archives into a table of human decisions.

pub mod annotation;
pub mod explain;
pub mod features;
pub mod game;
pub mod judge;
pub mod outlook;
pub mod ratings;
pub mod score;
#[cfg(feature = "table")]
pub mod sink;
pub mod split;
pub mod tactics;
pub mod themes;
pub mod web;

use game::{Bare, GameVisitor, Movetext, Options, Row, Step};
use pgn_reader::Reader;
use score::Scale;
use shakmaty::{Chess, EnPassantMode, fen::Fen};

fn fen_of(pos: &Chess) -> String {
    Fen::from_position(pos, EnPassantMode::Legal).to_string()
}

/// `None` for games that are unrated, non standard, or unusable.
fn read(pgn: &[u8]) -> Option<Movetext> {
    Reader::new(pgn).read_game(&mut GameVisitor).ok()??
}

/// Parses one game. Unusable games give no rows.
pub fn parse_game(pgn: &[u8], options: &Options) -> Vec<Row> {
    read(pgn).map_or_else(Vec::new, |text| game::rows(text, options))
}

/// Every move of one usable game, with the position after it. Scores are on the scale of the report.
pub fn replay_game(pgn: &[u8]) -> Option<Vec<Step>> {
    Some(read(pgn)?.rescaled(Scale::ByDate).replay())
}

/// The moves of one game, for an engine to score. `None` when it would give no rows even then.
pub fn bare_game(pgn: &[u8]) -> Option<Bare> {
    read(pgn)?.bare()
}
