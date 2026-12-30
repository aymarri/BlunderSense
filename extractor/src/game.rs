//! Turns one annotated game into one row per move.

use std::ops::ControlFlow;

use pgn_reader::{Nag, RawComment, RawTag, SanPlus, Visitor};
use serde::Serialize;
use shakmaty::{CastlingMode, Chess, Move, Position};

use crate::annotation::Annotation;
use crate::features::{self, Features};
use crate::fen_of;
use crate::outlook::{self, Outlook};
use crate::score::{Scale, Score, win_probability};
use crate::themes;

#[derive(Clone, Debug)]
pub struct Options {
    /// Skip this many half moves at the start, where play is mostly memory.
    pub min_ply: u16,
    /// Also work out the narrow themes, which takes about as long as everything else together.
    pub themes: bool,
    /// What to do with Lichess's scores. The app's own never change.
    pub scale: Scale,
}

/// Lichess speed category, from the expected length of a 40 move game. Same as in data.py.
pub fn speed(base_s: u16, inc_s: u16) -> &'static str {
    match u32::from(base_s) + 40 * u32::from(inc_s) {
        0..30 => "ultrabullet",
        30..180 => "bullet",
        180..480 => "blitz",
        480..1500 => "rapid",
        _ => "classical",
    }
}

impl Default for Options {
    fn default() -> Self {
        Options {
            min_ply: 10,
            themes: false,
            scale: Scale::AsWritten,
        }
    }
}

/// One decision by one player. Fields named `after_*`, `played_*` and `spent_s` are only known
/// once the move has been made: they are for labels and analysis, never for model input.
#[derive(Clone, Debug)]
pub struct Row {
    pub game_id: String,
    pub date: u32,
    pub ply: u16,
    pub white_to_move: bool,
    pub mover_id: u64,
    pub opp_id: u64,
    pub mover_rating: u16,
    pub opp_rating: u16,
    pub base_s: u16,
    pub inc_s: u16,
    pub clock_s: u16,
    pub opp_clock_s: u16,
    pub eval_cp: i16,
    pub eval_is_mate: bool,
    pub win_before: f32,
    /// How much win probability the enemy gave away on the move just played.
    pub prev_opp_drop: f32,
    /// How much the mover gave away on their own previous move.
    pub prev_own_drop: f32,
    /// The scores come from the app's own small engine and not from Lichess.
    pub own_scores: bool,
    /// Ratings on chess.com mean something else, see ratings.rs.
    pub chess_com: bool,
    pub features: Features,
    pub outlook: Outlook,
    /// Moves of this game that lost 10 points or more so far, and everything lost added up. Counted
    /// from `min_ply` on, because the app's own engine does not look at the moves before.
    pub own_slips: u8,
    pub opp_slips: u8,
    pub own_lost: f32,
    pub opp_lost: f32,
    /// Seconds the enemy took for the move just played, and the mover for their own last one.
    pub opp_last_spent_s: u16,
    pub own_last_spent_s: u16,
    pub after_win: f32,
    pub after_drop: f32,
    /// Lichess's own verdict as a PGN glyph number: 4 blunder, 2 mistake, 6 inaccuracy, 0 none.
    pub after_mark: u8,
    pub played_from: u8,
    pub played_to: u8,
    pub spent_s: i16,
    /// One bit per entry of `themes::SITUATIONS`. Zero unless asked for.
    pub situations: u32,
    /// One bit per entry of `themes::WAYS`, and only for moves that lost something.
    pub after_ways: u32,
    /// The board and the move themselves. The browser app shows them, the table leaves them out.
    pub pos: Chess,
    pub chosen: Move,
}

/// The app signs the games that its own engine scored. See app/src/score.ts.
const OWN_SCORES: &[u8] = b"BlunderSense";

#[derive(Default)]
struct Player {
    name: Vec<u8>,
    rating: Option<u16>,
    is_bot: bool,
}

#[derive(Default)]
pub struct Tags {
    id: String,
    own_scores: bool,
    chess_com: bool,
    date: u32,
    time: Option<u32>,
    result: Option<char>,
    rated: bool,
    standard: bool,
    broken_rules: bool,
    time_control: Option<(u16, u16)>,
    players: [Player; 2],
}

impl Tags {
    fn read(&mut self, name: &[u8], raw: &[u8]) {
        match name {
            b"Event" => {
                self.rated = raw
                    .get(..5)
                    .is_some_and(|w| w.eq_ignore_ascii_case(b"rated"))
            }
            b"Annotator" => self.own_scores = raw == OWN_SCORES,
            b"Variant" => self.standard = raw == b"Standard",
            b"Site" | b"GameId" => {
                self.chess_com |= raw.starts_with(b"https://www.chess.com/");
                let id = raw.rsplit(|&b| b == b'/').next().unwrap_or(raw);
                self.id = String::from_utf8_lossy(id).into_owned();
            }
            b"UTCDate" => self.date = parse_date(raw),
            b"UTCTime" => self.time = parse_time(raw),
            b"Result" => {
                self.result = match raw {
                    b"1-0" => Some('w'),
                    b"0-1" => Some('b'),
                    b"1/2-1/2" => Some('d'),
                    _ => None,
                }
            }
            b"TimeControl" => self.time_control = parse_time_control(raw),
            b"Termination" => self.broken_rules = raw == b"Rules infraction",
            b"White" => self.players[0].name = raw.to_ascii_lowercase(),
            b"Black" => self.players[1].name = raw.to_ascii_lowercase(),
            b"WhiteElo" => self.players[0].rating = parse_number(raw),
            b"BlackElo" => self.players[1].rating = parse_number(raw),
            b"WhiteTitle" => self.players[0].is_bot = raw == b"BOT",
            b"BlackTitle" => self.players[1].is_bot = raw == b"BOT",
            _ => {}
        }
    }

    /// Rated standard games between two humans, with a clock.
    fn usable(&self) -> bool {
        self.rated
            && self.standard
            && !self.broken_rules
            && self.time_control.is_some()
            && self.players.iter().all(|p| p.rating.is_some() && !p.is_bot)
    }

    fn ids(&self) -> [u64; 2] {
        [0, 1].map(|side| player_id(&self.players[side].name))
    }
}

/// Everything above the moves. `None` for games that give no rows.
fn read_tags(pgn: &[u8]) -> Option<Tags> {
    let mut tags = Tags {
        standard: true,
        ..Tags::default()
    };
    for line in pgn.split(|&b| b == b'\n') {
        let Some(inner) = line.strip_prefix(b"[") else {
            break;
        };
        let mut parts = inner.splitn(2, |&b| b == b' ');
        let (Some(name), Some(rest)) = (parts.next(), parts.next()) else {
            continue;
        };
        let start = rest.iter().position(|&b| b == b'"')? + 1;
        let end = rest.iter().rposition(|&b| b == b'"')?;
        tags.read(name, rest.get(start..end)?);
    }
    tags.usable().then_some(tags)
}

/// Who played, White first, and how fast, without looking at the moves. `None` for games that give
/// no rows.
pub fn heading(pgn: &[u8]) -> Option<([u64; 2], &'static str)> {
    let tags = read_tags(pgn)?;
    let (base_s, inc_s) = tags.time_control?;
    Some((tags.ids(), speed(base_s, inc_s)))
}

/// A line for the calendar of games: which one, when it began, who played, and who won.
pub struct Played {
    pub game_id: String,
    pub date: u32,
    /// Seconds since midnight, UTC.
    pub time: u32,
    pub players: [u64; 2],
    pub base_s: u16,
    pub inc_s: u16,
    /// `w`, `b` or `d`.
    pub result: char,
}

impl Played {
    pub fn read(pgn: &[u8]) -> Option<Played> {
        let tags = read_tags(pgn)?;
        let (base_s, inc_s) = tags.time_control?;
        Some(Played {
            players: tags.ids(),
            date: tags.date,
            time: tags.time?,
            result: tags.result?,
            game_id: tags.id,
            base_s,
            inc_s,
        })
    }
}

/// Who played, White first. `None` for games that give no rows.
pub fn players_of(pgn: &[u8]) -> Option<[u64; 2]> {
    heading(pgn).map(|(ids, _)| ids)
}

struct Ply {
    pos: Chess,
    chosen: Move,
    note: Annotation,
    mark: u8,
}

pub struct Movetext {
    tags: Tags,
    pos: Chess,
    plies: Vec<Ply>,
}

/// Reads one usable game with all its comments.
pub struct GameVisitor;

impl Visitor for GameVisitor {
    type Tags = Tags;
    type Movetext = Movetext;
    type Output = Option<Movetext>;

    fn begin_tags(&mut self) -> ControlFlow<Self::Output, Tags> {
        ControlFlow::Continue(Tags {
            standard: true,
            ..Tags::default()
        })
    }

    fn tag(
        &mut self,
        tags: &mut Tags,
        name: &[u8],
        value: RawTag<'_>,
    ) -> ControlFlow<Self::Output> {
        tags.read(name, value.as_bytes());
        ControlFlow::Continue(())
    }

    fn begin_movetext(&mut self, tags: Tags) -> ControlFlow<Self::Output, Movetext> {
        if !tags.usable() {
            return ControlFlow::Break(None);
        }
        ControlFlow::Continue(Movetext {
            tags,
            pos: Chess::default(),
            plies: Vec::with_capacity(80),
        })
    }

    fn san(&mut self, text: &mut Movetext, san: SanPlus) -> ControlFlow<Self::Output> {
        let Ok(chosen) = san.san.to_move(&text.pos) else {
            return ControlFlow::Break(None);
        };
        let before = text.pos.clone();
        text.pos.play_unchecked(chosen);
        text.plies.push(Ply {
            pos: before,
            chosen,
            note: Annotation::default(),
            mark: 0,
        });
        ControlFlow::Continue(())
    }

    fn nag(&mut self, text: &mut Movetext, nag: Nag) -> ControlFlow<Self::Output> {
        if let Some(ply) = text.plies.last_mut() {
            ply.mark = nag.0;
        }
        ControlFlow::Continue(())
    }

    fn comment(
        &mut self,
        text: &mut Movetext,
        comment: RawComment<'_>,
    ) -> ControlFlow<Self::Output> {
        if let (Some(ply), Ok(comment)) = (
            text.plies.last_mut(),
            std::str::from_utf8(comment.as_bytes()),
        ) {
            let note = Annotation::parse(comment);
            ply.note.eval = ply.note.eval.or(note.eval);
            ply.note.clock = ply.note.clock.or(note.clock);
        }
        ControlFlow::Continue(())
    }

    fn end_game(&mut self, text: Movetext) -> Option<Movetext> {
        Some(text)
    }
}

/// A game for an engine to score.
#[derive(Debug, Serialize)]
pub struct Bare {
    pub id: String,
    /// Every move the way engines write them.
    pub moves: Vec<String>,
    /// The last move ended the game, so there is nothing left to score after it.
    pub over: bool,
}

impl Movetext {
    /// Brings Lichess's scores to the size they have today.
    pub fn rescaled(mut self, scale: Scale) -> Movetext {
        if !self.tags.own_scores {
            let factor = scale.factor(self.tags.date);
            for ply in &mut self.plies {
                ply.note.eval = ply.note.eval.map(|score| score.times(factor));
            }
        }
        self
    }

    /// `None` when a clock time is missing, because such a game gives no complete rows.
    pub fn bare(self) -> Option<Bare> {
        let timed = self.plies.iter().all(|ply| ply.note.clock.is_some());
        timed.then(|| Bare {
            id: self.tags.id,
            over: self.pos.is_game_over(),
            moves: self
                .plies
                .iter()
                .map(|ply| ply.chosen.to_uci(CastlingMode::Standard).to_string())
                .collect(),
        })
    }
}

/// One half move of a game, for looking through it.
#[derive(Debug, Serialize)]
pub struct Step {
    pub uci: String,
    pub san: String,
    /// The position after the move.
    pub fen: String,
    /// White's winning chances after the move, where there is a score.
    pub win: Option<f32>,
    /// Seconds left on the mover's clock after the move.
    pub clock: Option<u32>,
}

impl Movetext {
    pub fn replay(self) -> Vec<Step> {
        let Movetext {
            pos: last, plies, ..
        } = self;
        let mut steps = Vec::with_capacity(plies.len());
        for (index, ply) in plies.iter().enumerate() {
            let after = plies.get(index + 1).map_or(&last, |next| &next.pos);
            steps.push(Step {
                uci: ply.chosen.to_uci(CastlingMode::Standard).to_string(),
                san: SanPlus::from_move(ply.pos.clone(), ply.chosen).to_string(),
                fen: fen_of(after),
                win: win_after(after, index % 2, ply.note.eval),
                clock: ply.note.clock,
            });
        }
        steps
    }
}

/// White's winning chances after a move of `mover`, 0 for White. The final move of a game carries no
/// engine score, so its result is read off the board.
fn win_after(after: &Chess, mover: usize, eval: Option<Score>) -> Option<f32> {
    if after.is_checkmate() {
        Some(if mover == 0 { 1.0 } else { 0.0 })
    } else if let Some(score) = eval {
        Some(win_probability(score.clamped_cp()))
    } else if after.is_stalemate() || after.is_insufficient_material() {
        Some(0.5)
    } else {
        None
    }
}

pub fn rows(text: Movetext, options: &Options) -> Vec<Row> {
    let Movetext {
        tags,
        pos: last,
        plies,
    } = text.rescaled(options.scale);
    let (base_s, inc_s) = tags.time_control.expect("checked in begin_movetext");
    let ids = tags.ids();
    let ratings = [
        tags.players[0].rating.expect("checked in begin_movetext"),
        tags.players[1].rating.expect("checked in begin_movetext"),
    ];

    // Index 0 is White, 1 is Black.
    let mut clocks = [u32::from(base_s); 2];
    let mut drops = [0f32; 2];
    let mut slips = [0u8; 2];
    let mut lost = [0f32; 2];
    let mut spent = [0i64; 2];
    let mut before: Option<Score> = None;
    let mut out = Vec::with_capacity(plies.len());

    for (index, ply) in plies.iter().enumerate() {
        let me = index % 2;
        let them = 1 - me;
        let after_pos = plies.get(index + 1).map_or(&last, |next| &next.pos);
        let Some(clock_after) = ply.note.clock else {
            break;
        };

        let used = i64::from(clocks[me]) + i64::from(inc_s) - i64::from(clock_after);

        let Some(after_win_white) = win_after(after_pos, me, ply.note.eval) else {
            if before.is_none() {
                // The app's own engine leaves out the opening moves, which give no rows anyway.
                spent[me] = used;
                clocks[me] = clock_after;
                continue;
            }
            break;
        };

        if let Some(score) = before {
            let sign = if me == 0 { 1 } else { -1 };
            let eval_cp = sign * score.clamped_cp();
            let win_before = win_probability(eval_cp);
            let after_win = if me == 0 {
                after_win_white
            } else {
                1.0 - after_win_white
            };
            let drop = (win_before - after_win).max(0.0);

            if index >= usize::from(options.min_ply) {
                let turn = ply.pos.turn();
                let (mut situations, mut after_ways) = (0, 0);
                if options.themes {
                    let earlier = |back| Some(plies.get(index.checked_sub(back)?)?.chosen);
                    let last = [earlier(1), earlier(2)];
                    situations = themes::situations(&ply.pos, last, index as u16);
                    if drop >= themes::LOST_SOMETHING {
                        after_ways = themes::ways(&ply.pos, ply.chosen, after_pos);
                    }
                }
                let from = ply.chosen.from().expect("standard moves have an origin");
                out.push(Row {
                    game_id: tags.id.clone(),
                    date: tags.date,
                    ply: index as u16,
                    white_to_move: me == 0,
                    mover_id: ids[me],
                    opp_id: ids[them],
                    mover_rating: ratings[me],
                    opp_rating: ratings[them],
                    base_s,
                    inc_s,
                    clock_s: clamp_u16(clocks[me]),
                    opp_clock_s: clamp_u16(clocks[them]),
                    eval_cp: eval_cp as i16,
                    eval_is_mate: score.is_mate(),
                    win_before,
                    prev_opp_drop: drops[them],
                    prev_own_drop: drops[me],
                    own_scores: tags.own_scores,
                    chess_com: tags.chess_com,
                    features: features::extract(&ply.pos),
                    outlook: outlook::look(&ply.pos, index.checked_sub(1).map(|i| plies[i].chosen)),
                    own_slips: slips[me],
                    opp_slips: slips[them],
                    own_lost: lost[me],
                    opp_lost: lost[them],
                    opp_last_spent_s: spent[them].clamp(0, 65_535) as u16,
                    own_last_spent_s: spent[me].clamp(0, 65_535) as u16,
                    after_win,
                    after_drop: drop,
                    after_mark: ply.mark,
                    played_from: u8::from(features::orient(from, turn)),
                    played_to: u8::from(features::orient(ply.chosen.to(), turn)),
                    spent_s: used.clamp(0, i64::from(i16::MAX)) as i16,
                    situations,
                    after_ways,
                    pos: ply.pos.clone(),
                    chosen: ply.chosen,
                });
                slips[me] += u8::from(drop >= themes::LOST_SOMETHING && slips[me] < u8::MAX);
                lost[me] += drop;
            }
            drops[me] = drop;
        }

        before = ply.note.eval;
        spent[me] = used;
        clocks[me] = clock_after;
    }
    out
}

fn clamp_u16(value: u32) -> u16 {
    value.min(u32::from(u16::MAX)) as u16
}

fn parse_number<T: std::str::FromStr>(raw: &[u8]) -> Option<T> {
    std::str::from_utf8(raw).ok()?.parse().ok()
}

/// `2024.05.31` to `20240531`, or 0 when unknown.
fn parse_date(raw: &[u8]) -> u32 {
    let digits: Vec<u8> = raw.iter().copied().filter(u8::is_ascii_digit).collect();
    if digits.len() == 8 {
        parse_number(&digits).unwrap_or(0)
    } else {
        0
    }
}

/// `23:59:01` to seconds since midnight.
fn parse_time(raw: &[u8]) -> Option<u32> {
    let mut parts = raw.split(|&b| b == b':').map(parse_number::<u32>);
    let (hours, minutes, seconds) = (parts.next()??, parts.next()??, parts.next()??);
    Some(3600 * hours + 60 * minutes + seconds)
}

/// `180+2`. Correspondence games (`-`) have no clock and are skipped.
fn parse_time_control(raw: &[u8]) -> Option<(u16, u16)> {
    let (base, inc) = std::str::from_utf8(raw).ok()?.split_once('+')?;
    Some((base.parse().ok()?, inc.parse().ok()?))
}

/// FNV-1a. Usernames never leave the extractor: rows only carry this stable number, which is
/// enough to keep one person's games on one side of a train/test split.
pub fn player_id(name: &[u8]) -> u64 {
    name.iter().fold(0xcbf2_9ce4_8422_2325, |hash, &byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    })
}
