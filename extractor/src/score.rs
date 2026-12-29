//! Engine scores and win probability.
//!
//! The curve is the one Lichess itself uses (scalachess, `core/src/main/scala/eval.scala`).

/// Fitted by Lichess on rapid games between strong players.
const MULTIPLIER: f64 = -0.003_682_08;

/// Scores past this are treated as equally won or lost. Mates sit here too.
pub const CP_CEILING: i32 = 1000;

/// An engine score, always from White's point of view, as stored in Lichess PGNs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Score {
    Cp(i32),
    /// Moves to mate. Positive when White is winning.
    Mate(i32),
}

impl Score {
    /// Parses the payload of `[%eval ...]`: `0.17`, `-3.2`, `#5`, `#-2`, `1.3,20` (score, depth).
    pub fn parse(text: &str) -> Option<Score> {
        let text = text.split(',').next()?.trim();
        if let Some(mate) = text.strip_prefix('#') {
            return mate.parse().ok().map(Score::Mate);
        }
        let pawns: f64 = text.parse().ok()?;
        pawns
            .is_finite()
            .then(|| Score::Cp((pawns * 100.0).round() as i32))
    }

    /// Centipawns from White's point of view, clamped to the ceiling.
    pub fn clamped_cp(self) -> i32 {
        match self {
            Score::Cp(cp) => cp.clamp(-CP_CEILING, CP_CEILING),
            Score::Mate(n) if n > 0 => CP_CEILING,
            Score::Mate(_) => -CP_CEILING,
        }
    }

    /// Mates stay as they are.
    pub fn times(self, factor: f64) -> Score {
        match self {
            Score::Cp(cp) => Score::Cp((f64::from(cp) * factor).round() as i32),
            mate => mate,
        }
    }

    pub fn is_mate(self) -> bool {
        matches!(self, Score::Mate(_))
    }
}

/// How large Lichess's scores were in each period, compared with the time the model learned from.
/// Lichess changed its engine and its units several times. From each date on, a score has to be
/// multiplied by the factor next to it. Learned and tested in reports/own-scores.
pub const PERIODS: [(u32, f64); 8] = [
    (0, 1.3),
    (20_190_101, 1.08),
    (20_201_201, 1.0),
    (20_210_601, 0.83),
    (20_221_205, 1.23),
    (20_240_301, 1.31),
    (20_260_726, 1.15),
    (20_260_906, 1.0),
];

/// What to do with the scores in a Lichess game before anything else.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum Scale {
    /// Leave them alone.
    #[default]
    AsWritten,
    /// Multiply them by the factor of their period.
    ByDate,
    Times(f64),
}

impl Scale {
    pub fn factor(self, date: u32) -> f64 {
        match self {
            Scale::AsWritten => 1.0,
            Scale::Times(factor) => factor,
            Scale::ByDate => {
                let now = PERIODS.iter().rev().find(|&&(from, _)| from <= date);
                now.map_or(1.0, |&(_, factor)| factor)
            }
        }
    }
}

/// Win probability in `[0, 1]` for the side the score belongs to.
pub fn win_probability(cp: i32) -> f32 {
    let cp = cp.clamp(-CP_CEILING, CP_CEILING) as f64;
    (1.0 / (1.0 + (MULTIPLIER * cp).exp())) as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_every_eval_format() {
        assert_eq!(Score::parse("0.17"), Some(Score::Cp(17)));
        assert_eq!(Score::parse("-3.2"), Some(Score::Cp(-320)));
        assert_eq!(Score::parse("#5"), Some(Score::Mate(5)));
        assert_eq!(Score::parse("#-2"), Some(Score::Mate(-2)));
        assert_eq!(Score::parse("1.3,20"), Some(Score::Cp(130)));
        assert_eq!(Score::parse("junk"), None);
        assert_eq!(Score::parse("NaN"), None);
    }

    #[test]
    fn every_game_belongs_to_the_last_period_that_began_before_it() {
        assert!(PERIODS.is_sorted_by(|a, b| a.0 < b.0));
        assert_eq!(PERIODS[0].0, 0);
        for (i, &(from, factor)) in PERIODS.iter().enumerate() {
            assert_eq!(Scale::ByDate.factor(from), factor);
            if i > 0 {
                assert_eq!(Scale::ByDate.factor(from - 1), PERIODS[i - 1].1);
            }
        }
        assert_eq!(
            PERIODS.last().unwrap().1,
            1.0,
            "the model learned from today's scores"
        );
        assert_eq!(Score::Cp(-120).times(1.25), Score::Cp(-150));
        assert_eq!(Score::Mate(3).times(1.25), Score::Mate(3));
    }

    #[test]
    fn the_periods_are_those_of_the_study() {
        let study = include_str!("../../reports/own-scores/scale.json");
        let found: serde_json::Value = serde_json::from_str(study).unwrap();
        let learned = found["periods"].as_array().unwrap().iter().map(|period| {
            assert_eq!(period["passes"], true);
            let from = period["from"].as_u64().unwrap() as u32;
            (from, period["factor"].as_f64().unwrap())
        });
        assert_eq!(learned.collect::<Vec<_>>(), PERIODS);
    }

    #[test]
    fn win_probability_matches_lichess() {
        assert!((win_probability(0) - 0.5).abs() < 1e-6);
        // 50 + 50 * (2 / (1 + exp(-0.00368208 * 100)) - 1) = 59.10
        assert!((win_probability(100) - 0.5910).abs() < 1e-4);
        assert!((win_probability(300) + win_probability(-300) - 1.0).abs() < 1e-6);
        assert_eq!(win_probability(5000), win_probability(CP_CEILING));
    }

    #[test]
    fn losing_four_pawns_when_winning_easily_is_not_the_same_as_when_level() {
        let already_won = win_probability(900) - win_probability(500);
        let level = win_probability(0) - win_probability(-400);
        assert!(already_won < 0.20, "still winning, so not a blunder");
        assert!(level > 0.30, "a clear blunder");
    }

    #[test]
    fn mates_clamp_to_the_ceiling() {
        assert_eq!(Score::Mate(3).clamped_cp(), CP_CEILING);
        assert_eq!(Score::Mate(-1).clamped_cp(), -CP_CEILING);
        assert_eq!(Score::Cp(-4000).clamped_cp(), -CP_CEILING);
    }
}
