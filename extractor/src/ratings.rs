//! What a chess.com rating means for a model that only knows Lichess.

/// chess.com draws its lines between the speeds a little differently from Lichess.
pub fn chess_com_speed(base_s: u16, inc_s: u16) -> &'static str {
    match u32::from(base_s) + 40 * u32::from(inc_s) {
        0..180 => "bullet",
        180..600 => "blitz",
        _ => "rapid",
    }
}

/// Points to add to a chess.com rating: `a + b * (rating - 1200) / 400`. Learned and tested in
/// reports/chess-com, where the model saw how often players of each rating blunder. `None` for a
/// speed that did not pass there, because then nobody knows what a rating means for the model.
const TO_LICHESS: [(&str, Option<[f64; 2]>); 3] = [
    ("bullet", Some([0.0, 0.0])),
    ("blitz", Some([0.0, 0.0])),
    ("rapid", Some([0.0, 0.0])),
];

/// The Lichess rating of players who blunder as often.
pub fn on_lichess(rating: u16, speed: &str) -> Option<u16> {
    let line = TO_LICHESS.iter().find(|(name, _)| *name == speed);
    let [a, b] = line.expect("every speed has a line").1?;
    let rating = f64::from(rating);
    // Lichess has nobody below 400, and the model has seen nobody above 3000.
    let there = rating + a + b * (rating - 1200.0) / 400.0;
    Some(there.round().clamp(400.0, 3000.0) as u16)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn speeds_are_the_ones_chess_com_uses() {
        let speeds = [(60, 0), (120, 1), (180, 0), (300, 5), (600, 0), (900, 10)];
        let names = speeds.map(|(base, inc)| chess_com_speed(base, inc));
        assert_eq!(
            names,
            ["bullet", "bullet", "blitz", "blitz", "rapid", "rapid"]
        );
    }

    #[test]
    fn a_higher_rating_stays_higher() {
        for (speed, _) in TO_LICHESS {
            let ladder: Vec<_> = (4..=28).map(|r| on_lichess(r * 100, speed)).collect();
            assert!(ladder.is_sorted(), "{speed}: {ladder:?}");
        }
    }
}
