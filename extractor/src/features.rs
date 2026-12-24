//! Facts about a position that are known *before* the player moves.
//!
//! Everything is expressed from the mover's side: the board is flipped when Black is to move,
//! so a model never has to learn the same idea twice.

use shakmaty::{CastlingSide, Chess, Color, EnPassantMode, Position, Role, Square};

pub const NO_FILE: u8 = 255;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Features {
    /// 64 squares at 4 bits each, a1 first, low nibble first.
    /// 0 empty, 1 to 6 own P N B R Q K, 7 to 12 enemy P N B R Q K.
    pub board: [u8; 32],
    /// Bits: own kingside, own queenside, enemy kingside, enemy queenside.
    pub castling: u8,
    pub ep_file: u8,
    pub in_check: bool,
    pub legal_moves: u8,
    pub legal_captures: u8,
    pub legal_checks: u8,
    pub own_material: u8,
    pub opp_material: u8,
    /// Knights, bishops, rooks and queens left on the board. A simple measure of game phase.
    pub pieces_left: u8,
    /// Total value of own pieces that can be won at first glance, and the same for the enemy.
    pub own_hanging: u8,
    pub opp_hanging: u8,
    /// The mover has mate in one.
    pub has_mate_in_1: bool,
    /// The enemy would have mate in one if the mover passed.
    pub faces_mate_in_1: bool,
}

pub fn value(role: Role) -> u8 {
    match role {
        Role::Pawn => 1,
        Role::Knight | Role::Bishop => 3,
        Role::Rook => 5,
        Role::Queen => 9,
        Role::King => 0,
    }
}

/// Mirrors a square for Black so that the mover always plays up the board.
pub fn orient(sq: Square, turn: Color) -> Square {
    match turn {
        Color::White => sq,
        Color::Black => sq.flip_vertical(),
    }
}

pub fn extract(pos: &Chess) -> Features {
    let turn = pos.turn();
    let board = pos.board();

    let mut packed = [0u8; 32];
    let mut material = [0u8; 2];
    let mut pieces_left = 0;
    for sq in board.occupied() {
        let piece = board.piece_at(sq).expect("occupied square has a piece");
        let own = piece.color == turn;
        let code = role_code(piece.role) + if own { 0 } else { 6 };
        let index = usize::from(orient(sq, turn));
        packed[index / 2] |= code << (4 * (index % 2));
        material[usize::from(!own)] += value(piece.role);
        if !matches!(piece.role, Role::Pawn | Role::King) {
            pieces_left += 1;
        }
    }

    let castles = pos.castles();
    let castling = [
        (turn, CastlingSide::KingSide),
        (turn, CastlingSide::QueenSide),
        (!turn, CastlingSide::KingSide),
        (!turn, CastlingSide::QueenSide),
    ]
    .iter()
    .enumerate()
    .fold(0, |bits, (i, &(color, side))| {
        bits | (u8::from(castles.has(color, side)) << i)
    });

    let legal = pos.legal_moves();
    let mut legal_captures = 0;
    let mut legal_checks = 0;
    let mut has_mate_in_1 = false;
    for &m in &legal {
        legal_captures += u8::from(m.is_capture());
        let mut next = pos.clone();
        next.play_unchecked(m);
        if next.is_check() {
            legal_checks += 1;
            has_mate_in_1 |= next.is_checkmate();
        }
    }

    Features {
        board: packed,
        castling,
        ep_file: pos
            .ep_square(EnPassantMode::Legal)
            .map_or(NO_FILE, |sq| u32::from(sq.file()) as u8),
        in_check: pos.is_check(),
        legal_moves: legal.len().min(255) as u8,
        legal_captures,
        legal_checks,
        own_material: material[0],
        opp_material: material[1],
        pieces_left,
        own_hanging: hanging_value(pos, turn),
        opp_hanging: hanging_value(pos, !turn),
        has_mate_in_1,
        faces_mate_in_1: faces_mate_in_1(pos),
    }
}

fn role_code(role: Role) -> u8 {
    match role {
        Role::Pawn => 1,
        Role::Knight => 2,
        Role::Bishop => 3,
        Role::Rook => 4,
        Role::Queen => 5,
        Role::King => 6,
    }
}

/// Value of `side`'s pieces that are attacked while undefended, or attacked by something cheaper.
/// A static glance, not a search, so pinned defenders and longer exchanges are not resolved.
fn hanging_value(pos: &Chess, side: Color) -> u8 {
    let board = pos.board();
    let occupied = board.occupied();
    let mut total = 0u8;
    for sq in board.by_color(side) {
        let role = board.role_at(sq).expect("occupied square has a role");
        if role == Role::King {
            continue;
        }
        let attackers = board.attacks_to(sq, !side, occupied);
        if attackers.is_empty() {
            continue;
        }
        let undefended = board.attacks_to(sq, side, occupied).is_empty();
        let cheaper = attackers.into_iter().any(|a| {
            let attacker = board.role_at(a).expect("attacker exists");
            attacker != Role::King && value(attacker) < value(role)
        });
        if undefended || cheaper {
            total = total.saturating_add(value(role));
        }
    }
    total
}

fn faces_mate_in_1(pos: &Chess) -> bool {
    if pos.is_check() {
        return false;
    }
    let Ok(passed) = pos.clone().swap_turn() else {
        return false;
    };
    passed.legal_moves().iter().any(|&m| {
        let mut next = passed.clone();
        next.play_unchecked(m);
        next.is_checkmate()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use shakmaty::{CastlingMode, fen::Fen};

    fn features(fen: &str) -> Features {
        let fen: Fen = fen.parse().unwrap();
        extract(&fen.into_position(CastlingMode::Standard).unwrap())
    }

    fn square(f: &Features, index: usize) -> u8 {
        (f.board[index / 2] >> (4 * (index % 2))) & 0xf
    }

    #[test]
    fn starting_position() {
        let f = features("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
        assert_eq!(
            (f.legal_moves, f.legal_captures, f.legal_checks),
            (20, 0, 0)
        );
        assert_eq!(
            (f.own_material, f.opp_material, f.pieces_left),
            (39, 39, 14)
        );
        assert_eq!(f.castling, 0b1111);
        assert_eq!((f.own_hanging, f.opp_hanging), (0, 0));
        assert_eq!(square(&f, 4), 6, "own king on e1");
        assert_eq!(square(&f, 60), 12, "enemy king on e8");
    }

    #[test]
    fn black_to_move_sees_the_mirrored_board() {
        let white = features("4k3/8/8/8/8/8/4P3/4K2R w K - 0 1");
        let black = features("4k2r/4p3/8/8/8/8/8/4K3 b k - 0 1");
        assert_eq!(white, black);
    }

    #[test]
    fn sees_hanging_pieces_on_both_sides() {
        // White's queen is attacked by a defended pawn. Black's loose rook is attacked by a bishop.
        let f = features("6k1/2p5/3p4/4Q3/7r/8/5B2/4K3 w - - 0 1");
        assert_eq!(f.own_hanging, 9);
        assert_eq!(f.opp_hanging, 5);
    }

    #[test]
    fn sees_mate_threats() {
        // Scholar's mate pattern: White to move mates, Black to move is facing it.
        let mate = "r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR";
        assert!(features(&format!("{mate} w KQkq - 0 1")).has_mate_in_1);
        assert!(features(&format!("{mate} b KQkq - 0 1")).faces_mate_in_1);
    }
}
