//! The blunder model from stage 1, trees and network together, without Python.
//!
//! `blundersense/export.py` writes the trained model to one small file. This reads it and gives the
//! same answers as `blundersense/judge.py`, straight from the extractor's rows, so that the browser
//! cannot disagree with the studies about what a position looked like.

use crate::game::Row;

const MAGIC: &[u8; 4] = b"BSM2";
const HABITS_MAGIC: &[u8; 4] = b"BSH1";
/// How many habits `blundersense/habits.py` knows: a bad square, and a wrong capture.
pub const HABITS: usize = 2;
const WIDTH: usize = 64;
const BLOCKS: usize = 5;
const SQUARES: usize = 64;
const PIECES: usize = 13;
const ATTACKS: usize = 16;
const MARKS: usize = 3;
/// Inputs of the trees, in the order of `columns.everything()` in Python. The small models for the
/// habits only use the first 24.
pub const INPUTS: usize = 47;
/// The network sees the same, and the four castling rights.
const CONTEXT: usize = INPUTS + 4;
/// Where the seconds are among the inputs. The network gets them on a log scale.
const LOGGED: [usize; 6] = [2, 3, 5, 6, 24, 25];

type Channels = [f32; WIDTH];

struct Reader<'a>(&'a [u8]);

impl Reader<'_> {
    fn take<const N: usize>(&mut self) -> Option<[u8; N]> {
        let (head, rest) = self.0.split_first_chunk::<N>()?;
        self.0 = rest;
        Some(*head)
    }

    fn count(&mut self) -> Option<usize> {
        self.take().map(|b| u32::from_le_bytes(b) as usize)
    }

    fn floats(&mut self, n: usize) -> Option<Vec<f32>> {
        (0..n)
            .map(|_| self.take().map(f32::from_le_bytes))
            .collect()
    }

    /// Numbers of the network come with 16 bits, which is exact enough and half the download.
    fn halves(&mut self, n: usize) -> Option<Vec<f32>> {
        (0..n)
            .map(|_| self.take().map(|b| half(u16::from_le_bytes(b))))
            .collect()
    }

    fn rows(&mut self, n: usize) -> Option<Vec<Channels>> {
        let row = |r: &mut Self| r.halves(WIDTH)?.try_into().ok();
        (0..n).map(|_| row(self)).collect()
    }
}

/// A number with 16 bits as one with 32. Neither infinities nor tiny ones below 2^-14 matter here,
/// but the tiny ones are read correctly anyway.
fn half(bits: u16) -> f32 {
    let sign = if bits >> 15 == 1 { -1.0 } else { 1.0 };
    let (exponent, fraction) = (i32::from(bits >> 10 & 31), f32::from(bits & 1023));
    sign * match exponent {
        0 => fraction * 2f32.powi(-24),
        e => (1.0 + fraction / 1024.0) * 2f32.powi(e - 15),
    }
}

struct Split {
    feature: u8,
    /// Children: zero or more is another split, negative is leaf `-(n + 1)`.
    left: i16,
    right: i16,
    threshold: f32,
}

struct Tree {
    splits: Vec<Split>,
    leaves: Vec<f32>,
}

impl Tree {
    fn read(r: &mut Reader) -> Option<Tree> {
        let count = r.count()?;
        let splits = (0..count)
            .map(|_| {
                Some(Split {
                    feature: r.take::<1>()?[0],
                    left: i16::from_le_bytes(r.take()?),
                    right: i16::from_le_bytes(r.take()?),
                    threshold: f32::from_le_bytes(r.take()?),
                })
            })
            .collect::<Option<_>>()?;
        Some(Tree {
            splits,
            leaves: r.floats(count + 1)?,
        })
    }

    fn value(&self, x: &[f32; INPUTS]) -> f32 {
        let mut at = 0i16;
        while at >= 0 {
            let split = &self.splits[at as usize];
            let left = x[usize::from(split.feature)] <= split.threshold;
            at = if left { split.left } else { split.right };
        }
        self.leaves[(-(at + 1)) as usize]
    }
}

/// A fully connected layer: one row of output weights per input, then the bias.
struct Dense {
    weights: Vec<Vec<f32>>,
    bias: Vec<f32>,
}

impl Dense {
    fn read(r: &mut Reader, inputs: usize, outputs: usize) -> Option<Dense> {
        Some(Dense {
            weights: (0..inputs)
                .map(|_| r.halves(outputs))
                .collect::<Option<_>>()?,
            bias: r.halves(outputs)?,
        })
    }

    fn run(&self, input: &[f32]) -> Vec<f32> {
        let mut out = self.bias.clone();
        for (row, &x) in self.weights.iter().zip(input) {
            for (o, w) in out.iter_mut().zip(row) {
                *o += w * x;
            }
        }
        out
    }
}

/// A 3 by 3 convolution with its batch normalisation folded in. Weights are stored by neighbour,
/// then input channel, so that inputs that are zero can be skipped. After a ReLU many are.
struct Conv {
    weights: Vec<Channels>,
    bias: Channels,
}

impl Conv {
    fn read(r: &mut Reader) -> Option<Conv> {
        Some(Conv {
            weights: r.rows(9 * WIDTH)?,
            bias: r.rows(1)?[0],
        })
    }

    fn run(&self, input: &[Channels; SQUARES], out: &mut [Channels; SQUARES]) {
        for (square, out) in out.iter_mut().enumerate() {
            let (rank, file) = ((square / 8) as isize, (square % 8) as isize);
            *out = self.bias;
            for neighbour in 0..9 {
                let r = rank + (neighbour / 3) as isize - 1;
                let f = file + (neighbour % 3) as isize - 1;
                if !(0..8).contains(&r) || !(0..8).contains(&f) {
                    continue;
                }
                let from = &input[(r * 8 + f) as usize];
                let weights = &self.weights[neighbour * WIDTH..(neighbour + 1) * WIDTH];
                for (x, row) in from.iter().zip(weights) {
                    if *x != 0.0 {
                        for (o, w) in out.iter_mut().zip(row) {
                            *o += w * x;
                        }
                    }
                }
            }
        }
    }
}

struct Block {
    first: Conv,
    second: Conv,
    adapt: Dense,
}

struct Net {
    /// Middle and size of every number of the situation.
    middle: Vec<f32>,
    scale: Vec<f32>,
    pieces: Vec<Channels>,
    attacks: Vec<Channels>,
    marks: Vec<Channels>,
    squares: Vec<Channels>,
    situation: [Dense; 2],
    blocks: Vec<Block>,
    head: [Dense; 2],
}

fn relu(values: &mut [f32]) {
    for v in values {
        *v = v.max(0.0);
    }
}

impl Net {
    fn read(r: &mut Reader) -> Option<Net> {
        Some(Net {
            middle: r.floats(CONTEXT)?,
            scale: r.floats(CONTEXT)?,
            pieces: r.rows(PIECES)?,
            attacks: r.rows(ATTACKS)?,
            marks: r.rows(MARKS)?,
            squares: r.rows(SQUARES)?,
            situation: [
                Dense::read(r, CONTEXT, WIDTH)?,
                Dense::read(r, WIDTH, WIDTH)?,
            ],
            blocks: (0..BLOCKS)
                .map(|_| {
                    Some(Block {
                        first: Conv::read(r)?,
                        second: Conv::read(r)?,
                        adapt: Dense::read(r, WIDTH, 2 * WIDTH)?,
                    })
                })
                .collect::<Option<_>>()?,
            head: [Dense::read(r, 3 * WIDTH, WIDTH)?, Dense::read(r, WIDTH, 1)?],
        })
    }

    /// Log odds of a blunder.
    fn run(&self, row: &Row, inputs: &[f32; INPUTS]) -> f32 {
        let mut context = context(row, inputs);
        for ((x, middle), scale) in context.iter_mut().zip(&self.middle).zip(&self.scale) {
            *x = ((*x - middle) * scale).clamp(-5.0, 5.0);
        }
        let mut situation = self.situation[0].run(&context);
        relu(&mut situation);
        situation = self.situation[1].run(&situation);
        relu(&mut situation);

        let board = unpack(&row.features.board);
        let attacks = unpack(&row.outlook.attacks);
        let mut x = [[0f32; WIDTH]; SQUARES];
        for (square, x) in x.iter_mut().enumerate() {
            let mark = match square as u8 {
                to if to == row.outlook.last_to => 2,
                from if from == row.outlook.last_from => 1,
                _ => 0,
            };
            let parts = [
                &self.pieces[usize::from(board[square])],
                &self.attacks[usize::from(attacks[square])],
                &self.marks[mark],
                &self.squares[square],
            ];
            for part in parts {
                for (x, p) in x.iter_mut().zip(part) {
                    *x += p;
                }
            }
        }
        let mut half = [[0f32; WIDTH]; SQUARES];
        let mut out = [[0f32; WIDTH]; SQUARES];
        for block in &self.blocks {
            let adapt = block.adapt.run(&situation);
            let (scale, shift) = adapt.split_at(WIDTH);
            block.first.run(&x, &mut half);
            half.iter_mut().for_each(|h| relu(h));
            block.second.run(&half, &mut out);
            for (x, out) in x.iter_mut().zip(&out) {
                for c in 0..WIDTH {
                    x[c] = (x[c] + out[c] * (1.0 + scale[c]) + shift[c]).max(0.0);
                }
            }
        }

        let mut pooled = vec![0f32; 2 * WIDTH];
        for c in 0..WIDTH {
            let column = x.iter().map(|square| square[c]);
            pooled[c] = column.clone().sum::<f32>() / SQUARES as f32;
            pooled[WIDTH + c] = column.fold(f32::MIN, f32::max);
        }
        pooled.extend(situation);
        let mut hidden = self.head[0].run(&pooled);
        relu(&mut hidden);
        self.head[1].run(&hidden)[0]
    }
}

pub struct Judge {
    trees: Vec<Tree>,
    net: Net,
    /// Start, weight of the trees, weight of the network, all in log odds.
    blend: [f32; 3],
    habits: Option<[Vec<Tree>; HABITS]>,
}

fn forest(r: &mut Reader) -> Option<Vec<Tree>> {
    (0..r.count()?).map(|_| Tree::read(r)).collect()
}

fn sum(trees: &[Tree], inputs: &[f32; INPUTS]) -> f64 {
    trees.iter().map(|t| f64::from(t.value(inputs))).sum()
}

fn read_habits(bytes: &[u8]) -> Option<[Vec<Tree>; HABITS]> {
    let mut r = Reader(bytes);
    if &r.take::<4>()? != HABITS_MAGIC {
        return None;
    }
    let habits = [forest(&mut r)?, forest(&mut r)?];
    r.0.is_empty().then_some(habits)
}

impl Judge {
    /// Adds the two small models of stage 5 from their own file. `false` when it is not one.
    pub fn read_habits(&mut self, bytes: &[u8]) -> bool {
        self.habits = read_habits(bytes);
        self.habits.is_some()
    }

    /// How likely a blunder in this position is a bad square, and how likely it is a capture.
    pub fn habits(&self, row: &Row) -> Option<[f64; HABITS]> {
        let inputs = inputs(row);
        let share = |trees: &Vec<Tree>| 1.0 / (1.0 + (-sum(trees, &inputs)).exp());
        Some(self.habits.as_ref()?.each_ref().map(share))
    }

    /// `None` when the file is not a model or was cut short.
    pub fn read(bytes: &[u8]) -> Option<Judge> {
        let mut r = Reader(bytes);
        if &r.take::<4>()? != MAGIC {
            return None;
        }
        let blend = r.floats(3)?.try_into().ok()?;
        let trees = forest(&mut r)?;
        let net = Net::read(&mut r)?;
        r.0.is_empty().then_some(Judge {
            trees,
            net,
            blend,
            habits: None,
        })
    }

    /// Chance that a typical player of this rating, with this much time, blunders here.
    pub fn chance(&self, row: &Row) -> f64 {
        let inputs = inputs(row);
        let trees = sum(&self.trees, &inputs);
        let net = f64::from(self.net.run(row, &inputs));
        // Python clips both to one in a million before mixing them.
        let edge = (1e6f64 - 1.0).ln();
        let [start, a, b] = self.blend.map(f64::from);
        let z = start + a * trees.clamp(-edge, edge) + b * net.clamp(-edge, edge);
        1.0 / (1.0 + (-z).exp())
    }
}

fn unpack(packed: &[u8; 32]) -> [u8; SQUARES] {
    std::array::from_fn(|i| (packed[i / 2] >> (4 * (i % 2))) & 0xf)
}

fn clock_share(row: &Row) -> f32 {
    (f64::from(row.clock_s) / f64::from(row.base_s.max(1))) as f32
}

fn inputs(row: &Row) -> [f32; INPUTS] {
    let (f, o) = (&row.features, &row.outlook);
    let flag = |b: bool| f32::from(u8::from(b));
    [
        row.mover_rating.into(),
        row.opp_rating.into(),
        row.clock_s.into(),
        row.opp_clock_s.into(),
        clock_share(row),
        row.base_s.into(),
        row.inc_s.into(),
        row.win_before,
        flag(row.eval_is_mate),
        row.ply.into(),
        row.prev_opp_drop,
        row.prev_own_drop,
        flag(f.in_check),
        f.legal_moves.into(),
        f.legal_captures.into(),
        f.legal_checks.into(),
        f.own_material.into(),
        f.opp_material.into(),
        f.pieces_left.into(),
        f.own_hanging.into(),
        f.opp_hanging.into(),
        flag(f.has_mate_in_1),
        flag(f.faces_mate_in_1),
        f.castling.into(),
        row.opp_last_spent_s.into(),
        row.own_last_spent_s.into(),
        row.own_slips.into(),
        row.opp_slips.into(),
        row.own_lost,
        row.opp_lost,
        o.last_took.into(),
        o.take_back.into(),
        o.best_gain.into(),
        o.next_gain.into(),
        o.average_loss,
        o.best_moves.into(),
        o.bad_moves.into(),
        o.threat.into(),
        o.threats.into(),
        o.own_pinned.into(),
        o.opp_pinned.into(),
        o.own_king_attacks.into(),
        o.opp_king_attacks.into(),
        o.own_passed.into(),
        o.opp_passed.into(),
        flag(o.own_boxed_in),
        flag(o.opp_boxed_in),
    ]
}

/// The same numbers as `context_of` in blundersense/net.py.
fn context(row: &Row, inputs: &[f32; INPUTS]) -> [f32; CONTEXT] {
    let mut out = [0f32; CONTEXT];
    out[..INPUTS].copy_from_slice(inputs);
    for at in LOGGED {
        out[at] = out[at].ln_1p();
    }
    for (bit, right) in out[INPUTS..].iter_mut().enumerate() {
        *right = f32::from(row.features.castling >> bit & 1);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tree_goes_left_when_equal() {
        let split = |feature, left, right, threshold| Split {
            feature,
            left,
            right,
            threshold,
        };
        let tree = Tree {
            splits: vec![split(0, 1, -1, 10.0), split(1, -2, -3, 0.5)],
            leaves: vec![1.0, 2.0, 3.0],
        };
        let mut x = [0f32; INPUTS];
        x[0] = 11.0;
        assert_eq!(tree.value(&x), 1.0);
        x[0] = 10.0;
        assert_eq!(tree.value(&x), 2.0);
        x[1] = 0.6;
        assert_eq!(tree.value(&x), 3.0);
    }

    #[test]
    fn a_convolution_sees_neighbours_but_not_past_the_edge() {
        let mut conv = Conv {
            weights: vec![[0.0; WIDTH]; 9 * WIDTH],
            bias: [0.5; WIDTH],
        };
        // Output channel 0 copies input channel 0 from the square one rank down.
        conv.weights[WIDTH][0] = 1.0;
        let mut input = [[0f32; WIDTH]; SQUARES];
        input[12][0] = 2.0;
        let mut out = [[0f32; WIDTH]; SQUARES];
        conv.run(&input, &mut out);
        assert_eq!(out[20][0], 2.5);
        assert!(out.iter().enumerate().all(|(s, o)| s == 20 || o[0] == 0.5));
    }

    #[test]
    fn a_broken_file_is_refused() {
        assert!(Judge::read(b"nope").is_none());
        assert!(Judge::read(b"BSM1\0\0\0\0").is_none());
        assert!(read_habits(b"BSH1\0\0\0\0").is_none());
        assert!(read_habits(b"BSH1\0\0\0\0\0\0\0\0").is_some());
    }
}
