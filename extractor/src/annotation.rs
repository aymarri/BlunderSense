//! Reads the `[%eval ...]` and `[%clk ...]` commands Lichess writes in move comments.

use crate::score::Score;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Annotation {
    pub eval: Option<Score>,
    /// Seconds left on the mover's clock after the move, increment included.
    pub clock: Option<u32>,
}

impl Annotation {
    pub fn parse(comment: &str) -> Annotation {
        Annotation {
            eval: command(comment, "%eval").and_then(Score::parse),
            clock: command(comment, "%clk").and_then(parse_clock),
        }
    }
}

fn command<'a>(comment: &'a str, name: &str) -> Option<&'a str> {
    let start = comment.find(name)? + name.len();
    let rest = &comment[start..];
    rest.find(']').map(|end| rest[..end].trim())
}

/// `0:01:30` or `0:00:09.4` to whole seconds.
fn parse_clock(text: &str) -> Option<u32> {
    let mut parts = text.split(':');
    let hours: u32 = parts.next()?.parse().ok()?;
    let minutes: u32 = parts.next()?.parse().ok()?;
    let seconds: f32 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || !(0.0..60.0).contains(&seconds) || minutes > 59 {
        return None;
    }
    Some(hours * 3600 + minutes * 60 + seconds as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_commands() {
        let a = Annotation::parse(" [%eval -1.25] [%clk 0:02:59] ");
        assert_eq!(a.eval, Some(Score::Cp(-125)));
        assert_eq!(a.clock, Some(179));
    }

    #[test]
    fn missing_parts_are_none() {
        assert_eq!(Annotation::parse("a plain comment"), Annotation::default());
        let a = Annotation::parse("[%clk 1:00:00]");
        assert_eq!((a.eval, a.clock), (None, Some(3600)));
    }

    #[test]
    fn rejects_malformed_clocks() {
        assert_eq!(parse_clock("0:75:00"), None);
        assert_eq!(parse_clock("12:30"), None);
        assert_eq!(parse_clock("0:00:09.4"), Some(9));
    }
}
