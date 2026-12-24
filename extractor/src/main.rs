use std::fs::File;
use std::io::{self, BufReader, Read};
use std::path::PathBuf;
use std::sync::mpsc::sync_channel;
use std::thread;
use std::time::Instant;

use anyhow::{Context, Result};
use clap::Parser;
use rayon::prelude::*;

use blundersense_extractor::{
    game::Options, parse_game, sink::Sink, split::SplitStats, split::annotated_games,
};

/// Turn a Lichess archive into a Parquet table with one row per human decision.
#[derive(Parser)]
#[command(version)]
struct Args {
    /// Folders, .pgn or .pgn.zst files, or - to read zstd data from standard input.
    #[arg(required = true)]
    inputs: Vec<PathBuf>,
    /// Where to write the Parquet file.
    #[arg(short, long)]
    out: PathBuf,
    /// Stop after this many annotated games.
    #[arg(long)]
    max_games: Option<u64>,
    /// Skip this many half moves at the start of each game.
    #[arg(long, default_value_t = 10)]
    min_ply: u16,
}

const BATCH: usize = 2048;

/// Replaces each folder with the archives inside it, so that no shell wildcards are needed.
fn expand(inputs: &[PathBuf]) -> Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for input in inputs {
        if !input.is_dir() {
            files.push(input.clone());
            continue;
        }
        let mut found: Vec<PathBuf> = std::fs::read_dir(input)?
            .map(|entry| entry.map(|e| e.path()))
            .collect::<io::Result<_>>()?;
        found.retain(|path| {
            path.extension()
                .is_some_and(|ext| ext == "zst" || ext == "pgn")
        });
        anyhow::ensure!(!found.is_empty(), "no games in {}", input.display());
        found.sort();
        files.extend(found);
    }
    Ok(files)
}

fn open(path: &PathBuf) -> Result<Box<dyn Read + Send>> {
    if path.as_os_str() == "-" {
        return Ok(Box::new(zstd::Decoder::new(io::stdin())?));
    }
    let file = File::open(path).with_context(|| format!("cannot open {}", path.display()))?;
    if path.extension().is_some_and(|ext| ext == "zst") {
        Ok(Box::new(zstd::Decoder::new(file)?))
    } else {
        Ok(Box::new(BufReader::new(file)))
    }
}

fn main() -> Result<()> {
    let args = Args::parse();
    let options = Options {
        min_ply: args.min_ply,
    };
    let inputs = expand(&args.inputs)?
        .iter()
        .map(open)
        .collect::<Result<Vec<_>>>()?;
    let mut sink = Sink::create(&args.out)?;
    let started = Instant::now();

    let (send, receive) = sync_channel::<Vec<Vec<u8>>>(8);
    let max_games = args.max_games.unwrap_or(u64::MAX);
    let reader = thread::spawn(move || {
        let mut batch = Vec::with_capacity(BATCH);
        let mut kept = 0u64;
        let mut total = SplitStats::default();
        for input in inputs {
            let stats = annotated_games(input, |game| {
                if kept >= max_games {
                    return false;
                }
                kept += 1;
                batch.push(game.to_vec());
                // The receiver only disappears if writing failed, which is reported below.
                batch.len() < BATCH || send.send(std::mem::take(&mut batch)).is_ok()
            })?;
            total.games_seen += stats.games_seen;
            total.games_kept += stats.games_kept;
            total.truncated |= stats.truncated;
        }
        let _ = send.send(batch);
        io::Result::Ok(total)
    });

    for batch in receive {
        let rows: Vec<_> = batch
            .par_iter()
            .flat_map_iter(|game| parse_game(game, &options))
            .collect();
        sink.write(&rows)?;
    }

    let stats = reader.join().expect("reader thread panicked")?;
    let rows = sink.finish()?;
    eprintln!(
        "{} games read, {} annotated, {} rows in {:.1}s{}",
        stats.games_seen,
        stats.games_kept,
        rows,
        started.elapsed().as_secs_f32(),
        if stats.truncated {
            " (partial input, cut off games dropped)"
        } else {
            ""
        }
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_becomes_its_archives() {
        let data = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/data"));
        let expected = vec![data.join("sample.pgn")];
        assert_eq!(expand(&[data]).unwrap(), expected);
        assert_eq!(expand(&expected).unwrap(), expected);
        assert!(expand(&[PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/src"))]).is_err());
    }
}
