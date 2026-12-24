//! Explains moves in bulk: one JSON question per input line, one JSON answer per output line.

use std::io::{self, BufRead, Write};

use blundersense_extractor::explain::explain_json;

fn main() -> io::Result<()> {
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in io::stdin().lock().lines() {
        writeln!(out, "{}", explain_json(&line?))?;
    }
    out.flush()
}
