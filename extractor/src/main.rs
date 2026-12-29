use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::sync_channel;
use std::thread;
use std::time::Instant;

use anyhow::{Context, Result};
use clap::Parser;
use rayon::prelude::*;

use blundersense_extractor::{
    game::{Options, heading, player_id, players_of},
    judge::Judge,
    parse_game,
    score::Scale,
    sink::Sink,
    split::{SplitStats, timed_games},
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
    /// Also mark the narrow themes of stage 5.
    #[arg(long)]
    themes: bool,
    /// Multiply Lichess's scores by this. `date` takes the factor of the time when a game was played.
    #[arg(long, value_parser = read_scale)]
    scale: Option<Scale>,
    /// Instead of rows, count analysed games per player. Writes "player,games" lines.
    #[arg(long)]
    count_players: bool,
    /// Keep only games with at least one of these players, given as one number per line.
    #[arg(long)]
    players: Option<PathBuf>,
    /// With --players: also keep this share of the games that have none of them.
    #[arg(long, default_value_t = 0.0, requires = "players")]
    others: f64,
    /// Keep only this share of the games, by a stable draw.
    #[arg(long, default_value_t = 1.0)]
    share: f64,
    /// Instead of rows, write the usable bullet, blitz and rapid games themselves.
    #[arg(long)]
    games: bool,
    /// With --games: the games without engine scores.
    #[arg(long, requires = "games")]
    unscored: bool,
    /// Add a column `typical` with what this model file says, for example app/public/model.bin.
    #[arg(long)]
    model: Option<PathBuf>,
}

fn read_scale(text: &str) -> Result<Scale, String> {
    match text {
        "date" => Ok(Scale::ByDate),
        _ => (text.parse().map(Scale::Times)).map_err(|_| "expected a number or `date`".into()),
    }
}

/// Which games to keep when only some players matter.
struct Wanted {
    players: HashSet<u64>,
    others: f64,
}

impl Wanted {
    fn read(path: &Path, others: f64) -> Result<Wanted> {
        let text = std::fs::read_to_string(path)
            .with_context(|| format!("cannot read {}", path.display()))?;
        let players = text
            .split_whitespace()
            .map(|line| line.parse().context("expected one player number per line"))
            .collect::<Result<_>>()?;
        Ok(Wanted { players, others })
    }

    fn keeps(&self, game: &[u8]) -> bool {
        let Some(ids) = players_of(game) else {
            return false;
        };
        if ids.iter().any(|id| self.players.contains(id)) {
            return true;
        }
        draw(game) < self.others
    }
}

/// A stable draw between 0 and 1 that depends on nothing but the game itself.
fn draw(game: &[u8]) -> f64 {
    let header = &game[..game.len().min(400)];
    (player_id(header) >> 11) as f64 / (1u64 << 53) as f64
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

fn write_counts(path: &Path, counts: &HashMap<u64, u32>) -> Result<u64> {
    let mut lines: Vec<_> = counts.iter().collect();
    lines.sort();
    let mut out = BufWriter::new(File::create(path)?);
    writeln!(out, "player,games")?;
    for (player, games) in &lines {
        writeln!(out, "{player},{games}")?;
    }
    out.flush()?;
    Ok(lines.len() as u64)
}

fn main() -> Result<()> {
    let args = Args::parse();
    let options = Options {
        min_ply: args.min_ply,
        themes: args.themes,
        scale: args.scale.unwrap_or_default(),
    };
    let wanted = match &args.players {
        Some(path) => Some(Wanted::read(path, args.others)?),
        None => None,
    };
    let inputs = expand(&args.inputs)?
        .iter()
        .map(open)
        .collect::<Result<Vec<_>>>()?;
    let judge = match &args.model {
        Some(path) => Some(Judge::read(&std::fs::read(path)?).context("not a model file")?),
        None => None,
    };
    let started = Instant::now();

    let (send, receive) = sync_channel::<Vec<Vec<u8>>>(8);
    let max_games = args.max_games.unwrap_or(u64::MAX);
    let (share, scored) = (args.share, !args.unscored);
    let reader = thread::spawn(move || {
        let mut batch = Vec::with_capacity(BATCH);
        let mut kept = 0u64;
        let mut total = SplitStats::default();
        for input in inputs {
            let stats = timed_games(input, scored, |game| {
                if kept >= max_games {
                    return false;
                }
                if share < 1.0 && draw(game) >= share {
                    return true;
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

    let kept = |game: &&Vec<u8>| wanted.as_ref().is_none_or(|w| w.keeps(game));
    let rows = if args.count_players {
        let mut counts: HashMap<u64, u32> = HashMap::new();
        for batch in receive {
            for id in batch.iter().filter_map(|game| players_of(game)).flatten() {
                *counts.entry(id).or_default() += 1;
            }
        }
        write_counts(&args.out, &counts)?
    } else if args.games {
        let mut out = BufWriter::new(File::create(&args.out)?);
        let mut written = 0;
        for game in receive.iter().flatten().filter(|game| kept(&game)) {
            let speed = heading(&game).map(|(_, speed)| speed);
            if matches!(speed, Some("bullet" | "blitz" | "rapid")) {
                out.write_all(game.trim_ascii_end())?;
                out.write_all(b"\n\n")?;
                written += 1;
            }
        }
        out.flush()?;
        written
    } else {
        let mut sink = Sink::create(&args.out)?;
        for batch in receive {
            let rows: Vec<_> = batch
                .par_iter()
                .filter(kept)
                .flat_map_iter(|game| parse_game(game, &options))
                .collect();
            match &judge {
                Some(judge) => {
                    let typical = rows.par_iter().map(|row| judge.chance(row)).collect();
                    sink.write_judged(&rows, typical)?;
                }
                None => sink.write(&rows)?,
            }
        }
        sink.finish()?
    };

    let stats = reader.join().expect("reader thread panicked")?;
    eprintln!(
        "{} games read, {} kept, {} lines written in {:.1}s{}",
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
