//! Turns Lichess game archives into a table of human decisions.

pub mod annotation;
pub mod explain;
pub mod features;
pub mod game;
pub mod judge;
pub mod score;
#[cfg(feature = "table")]
pub mod sink;
pub mod split;
pub mod tactics;
pub mod themes;
pub mod web;

use game::{Options, Row, RowVisitor};
use pgn_reader::Reader;

/// Parses one game. Games that are unrated, non standard, or unusable give no rows.
pub fn parse_game(pgn: &[u8], options: &Options) -> Vec<Row> {
    let mut visitor = RowVisitor { options };
    Reader::new(pgn)
        .read_game(&mut visitor)
        .ok()
        .flatten()
        .unwrap_or_default()
}
