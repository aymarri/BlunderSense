//! End to end checks on a small hand written archive.

use blundersense_extractor::{
    game::{Options, Played, Row, player_id, players_of},
    parse_game,
    score::Scale,
    sink::to_batch,
    split::annotated_games,
};

fn rows(min_ply: u16) -> Vec<Row> {
    let pgn = include_bytes!("data/sample.pgn");
    let mut out = Vec::new();
    let stats = annotated_games(&pgn[..], |game| {
        out.extend(parse_game(
            game,
            &Options {
                min_ply,
                themes: true,
                ..Options::default()
            },
        ));
        true
    })
    .unwrap();
    assert_eq!((stats.games_seen, stats.games_kept), (4, 3));
    out
}

#[test]
fn only_rated_human_games_survive() {
    let rows = rows(0);
    assert!(rows.iter().all(|r| r.game_id == "aaaaaaaa"));
    // Seven moves, but the first has no score before it.
    assert_eq!(rows.len(), 6);
}

#[test]
fn a_blunder_into_mate_in_one_is_a_large_drop() {
    let rows = rows(0);
    let nf6 = &rows[4];
    assert_eq!(nf6.ply, 5);
    assert!(!nf6.white_to_move);
    assert_eq!(nf6.eval_cp, 40, "Black was slightly better");
    assert!(nf6.features.faces_mate_in_1);
    assert!(nf6.after_drop > 0.45);
    assert_eq!(nf6.after_mark, 4, "Lichess marked it ??");
    assert_eq!(nf6.mover_id, player_id(b"bob"));
    assert_eq!(nf6.date, 20240531);
}

#[test]
fn clock_is_what_the_player_saw_before_moving() {
    let rows = rows(0);
    let nf6 = &rows[4];
    // 2:50 shown before the move, 2:41 after it with a 2 second increment: 11 seconds of thought.
    assert_eq!(nf6.clock_s, 170);
    assert_eq!(nf6.opp_clock_s, 177);
    assert_eq!(nf6.spent_s, 11);
}

#[test]
fn delivering_checkmate_is_never_a_blunder() {
    let rows = rows(0);
    let mate = rows.last().unwrap();
    assert_eq!(mate.after_win, 1.0);
    assert_eq!(mate.after_drop, 0.0);
    assert!(mate.features.has_mate_in_1);
    assert!(mate.prev_opp_drop > 0.45, "knows the enemy just blundered");
}

#[test]
fn min_ply_skips_the_opening() {
    assert_eq!(rows(5).len(), 2);
    assert!(rows(10).is_empty());
}

#[test]
fn an_opening_without_scores_does_not_matter() {
    let whole = String::from_utf8_lossy(include_bytes!("data/sample.pgn"));
    let game = whole.split("\n[Event ").next().unwrap();
    let late = game.replacen("[%eval 0.3] ", "", 2);
    let options = Options {
        min_ply: 4,
        ..Options::default()
    };
    let [all, some] = [game, late.as_str()].map(|g| parse_game(g.as_bytes(), &options));
    assert_eq!((all.len(), some.len()), (3, 3));
    for (a, b) in all.iter().zip(&some) {
        assert_eq!(
            (a.ply, a.clock_s, a.win_before),
            (b.ply, b.clock_s, b.win_before)
        );
        assert_eq!(a.after_drop, b.after_drop);
    }
}

#[test]
fn rows_convert_to_arrow() {
    let batch = to_batch(&rows(0)).unwrap();
    assert_eq!(batch.num_rows(), 6);
    assert_eq!(to_batch(&[]).unwrap().schema(), batch.schema());
}

#[test]
fn player_ids_match_the_python_side() {
    // tests/test_persistence.py checks the same value.
    assert_eq!(player_id(b"bob"), 0x004d_4419_134a_0a54);
}

#[test]
fn players_are_found_without_reading_the_moves() {
    let pgn = include_bytes!("data/sample.pgn");
    let mut found = Vec::new();
    annotated_games(&pgn[..], |game| {
        found.push(players_of(game));
        true
    })
    .unwrap();
    assert_eq!(
        found.iter().flatten().count(),
        1,
        "the same one game that gives rows"
    );
    assert!(
        found
            .iter()
            .flatten()
            .any(|ids| ids[1] == player_id(b"bob"))
    );
}

#[test]
fn the_calendar_says_when_a_game_began_and_who_won() {
    let game = "[Event \"Rated Blitz game\"]\n[Site \"https://lichess.org/abcd1234\"]\n\
                [White \"Ann\"]\n[Black \"Bob\"]\n[Result \"0-1\"]\n[UTCDate \"2017.06.30\"]\n\
                [UTCTime \"23:01:05\"]\n[WhiteElo \"1500\"]\n[BlackElo \"1510\"]\n\
                [TimeControl \"180+2\"]\n\n1. e4 e5 0-1\n";
    let found = Played::read(game.as_bytes()).unwrap();
    assert_eq!(found.game_id, "abcd1234");
    assert_eq!((found.date, found.time), (20170630, 82865));
    assert_eq!(found.players, [player_id(b"ann"), player_id(b"bob")]);
    assert_eq!((found.base_s, found.inc_s, found.result), (180, 2, 'b'));
    let unfinished = game.replace("[Result \"0-1\"]", "[Result \"*\"]");
    assert!(Played::read(unfinished.as_bytes()).is_none());
}

#[test]
fn scores_can_be_made_larger_but_never_the_apps_own() {
    let whole = String::from_utf8_lossy(include_bytes!("data/sample.pgn"));
    let game = whole.split("\n[Event ").next().unwrap();
    let own = game.replacen("\n", "\n[Annotator \"BlunderSense\"]\n", 1);
    let read = |pgn: &str, scale| {
        let options = Options {
            min_ply: 0,
            scale,
            ..Options::default()
        };
        let rows = parse_game(pgn.as_bytes(), &options);
        rows.iter().map(|r| r.eval_cp).collect::<Vec<_>>()
    };
    let before = read(game, Scale::AsWritten);
    assert!(before.contains(&40));
    let doubled = read(game, Scale::Times(2.0));
    let pairs = before.iter().zip(&doubled);
    assert!(pairs.clone().all(|(a, b)| 2 * a == *b || a.abs() == 1000));
    assert_eq!(read(&own, Scale::Times(2.0)), before);
}
