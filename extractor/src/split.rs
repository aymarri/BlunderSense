//! Cuts a PGN stream into whole games, keeping only the ones worth parsing.
//!
//! Only a small share of Lichess games carry engine scores. Rejecting the rest with a byte
//! search, before any chess parsing, is what makes a full month practical on a laptop.

use std::io::{self, Read};

use memchr::memmem;

const START: &[u8] = b"[Event ";
const BOUNDARY: &[u8] = b"\n[Event ";
const CHUNK: usize = 1 << 20;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SplitStats {
    pub games_seen: u64,
    pub games_kept: u64,
    /// The input ended mid stream, which is expected for a partial download.
    pub truncated: bool,
}

/// Calls `keep` with the text of each game that has both engine scores and clocks.
/// `keep` returns `false` to stop early.
pub fn annotated_games<R: Read>(
    input: R,
    keep: impl FnMut(&[u8]) -> bool,
) -> io::Result<SplitStats> {
    games(input, Kept::Scored, keep)
}

/// Which games to look at.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kept {
    /// With clocks and engine scores.
    Scored,
    /// With clocks and without engine scores.
    Unscored,
    Every,
}

/// The same, for any kind of game.
pub fn games<R: Read>(
    mut input: R,
    kept: Kept,
    mut keep: impl FnMut(&[u8]) -> bool,
) -> io::Result<SplitStats> {
    let has_eval = memmem::Finder::new(b"%eval");
    let has_clock = memmem::Finder::new(b"%clk");
    let boundary = memmem::Finder::new(BOUNDARY);

    let mut stats = SplitStats::default();
    let mut buffer: Vec<u8> = Vec::with_capacity(4 * CHUNK);
    let mut scanned = 0;
    let mut chunk = vec![0u8; CHUNK];

    let mut offer = |game: &[u8], stats: &mut SplitStats| -> bool {
        if !game.starts_with(START) {
            return true;
        }
        stats.games_seen += 1;
        let scored = has_eval.find(game).is_some() == (kept == Kept::Scored);
        if kept != Kept::Every && !(scored && has_clock.find(game).is_some()) {
            return true;
        }
        stats.games_kept += 1;
        keep(game)
    };

    loop {
        let read = match input.read(&mut chunk) {
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => {
                // The last game is probably cut in half, so it is dropped.
                stats.truncated = true;
                return Ok(stats);
            }
            Err(e) => return Err(e),
        };
        if read == 0 {
            offer(&buffer, &mut stats);
            return Ok(stats);
        }
        buffer.extend_from_slice(&chunk[..read]);

        let mut start = 0;
        while let Some(found) = boundary.find(&buffer[scanned.max(start)..]) {
            let end = scanned.max(start) + found + 1;
            if !offer(&buffer[start..end], &mut stats) {
                return Ok(stats);
            }
            start = end;
        }
        buffer.drain(..start);
        // A boundary may straddle two chunks, so re-check the last few bytes next time.
        scanned = buffer.len().saturating_sub(BOUNDARY.len());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str =
        "[Event \"Rated Blitz game\"]\n\n1. e4 { [%eval 0.3] [%clk 0:03:00] } 1-0\n\n";
    const BARE: &str = "[Event \"Rated Blitz game\"]\n\n1. e4 { [%clk 0:03:00] } 1-0\n\n";

    /// Hands out a few bytes at a time to exercise every chunk boundary.
    struct Drip<'a>(&'a [u8], usize);
    impl Read for Drip<'_> {
        fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
            let n = self.1.min(self.0.len()).min(out.len());
            out[..n].copy_from_slice(&self.0[..n]);
            self.0 = &self.0[n..];
            Ok(n)
        }
    }

    #[test]
    fn finds_the_same_games_whatever_the_read_size() {
        let text = [GOOD, BARE, GOOD, BARE, GOOD].concat();
        for size in [1, 3, 7, 8, 64, 100_000] {
            let mut games = Vec::new();
            let stats = annotated_games(Drip(text.as_bytes(), size), |g| {
                games.push(String::from_utf8_lossy(g).trim().to_string());
                true
            })
            .unwrap();
            assert_eq!(
                (stats.games_seen, stats.games_kept),
                (5, 3),
                "read size {size}"
            );
            assert!(games.iter().all(|g| g == GOOD.trim()));
        }
    }

    #[test]
    fn picks_the_kind_it_is_asked_for() {
        let text = [
            GOOD,
            BARE,
            "[Event \"Rated Blitz game\"]\n\n1. e4 1-0\n\n",
            BARE,
        ]
        .concat();
        let count = |kept| games(text.as_bytes(), kept, |_| true).unwrap().games_kept;
        let kinds = [Kept::Scored, Kept::Unscored, Kept::Every];
        assert_eq!(kinds.map(count), [1, 2, 4]);
    }

    #[test]
    fn stops_when_asked() {
        let text = GOOD.repeat(10);
        let mut count = 0;
        annotated_games(text.as_bytes(), |_| {
            count += 1;
            count < 4
        })
        .unwrap();
        assert_eq!(count, 4);
    }
}
