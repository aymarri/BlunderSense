# The doubtful training positions

The 120 [training positions](positions.md) were picked with Stockfish at depth 18. Here it looked again, up to depth 28 or 60 seconds per search. **13 of them no longer hold up**, and the app leaves those out. The rest passed.

The numbers are winning chances. A right answer should be within 5 points of the best move, every other move should not, and the best of those should be at least 10 points worse.

| Rating | No. | Position | What is wrong |
|---|---|---|---|
| 1000 | 12 | [Black to move](https://lichess.org/analysis/standard/r3kb1r/ppp1qNpp/2n1pn2/8/2BP2b1/2N2P2/PPP3PP/R1BQK2R_b_KQkq_-_0_10?color=black) | Bxf3 (36%) counts as right, but Qxf7 (42%) is better |
| 1200 | 8 | [Black to move](https://lichess.org/analysis/standard/B4k1r/2p2ppp/5n2/8/5P2/pP1K2Pb/Pq1PQ2P/3R3R_b_-_-_0_23?color=black) | Bf5+ (49%) counts as right, but Qxa2 (56%) is better |
| 1200 | 10 | [Black to move](https://lichess.org/analysis/standard/r3k1nr/ppp3pp/2n2p2/1Nb5/4P1b1/1P1P2P1/PB3PBP/RN2R1K1_b_kq_-_0_14?color=black) | Bb6 (36%) counts as right, but O-O-O (45%) is better |
| 1200 | 12 | [White to move](https://lichess.org/analysis/standard/rn2r1k1/pppq1pbp/5np1/4p2b/4P2B/2PB1N1P/PP3PP1/RN1QK2R_w_KQ_-_0_12?color=white) | a4 (56%) is nearly as good, so the answer is not clear cut |
| 1200 | 18 | [Black to move](https://lichess.org/analysis/standard/r4rk1/1p3pp1/3p1n1B/p3n3/P2q4/6QP/1P3PPN/R4RK1_b_-_-_0_19?color=black) | Ne8 (44%) counts as right, but Ng6 (49%) is better |
| 1400 | 5 | [Black to move](https://lichess.org/analysis/standard/6rr/p1pk4/Qp5p/4P3/4p3/2K5/2P2q2/1R1R4_b_-_-_0_35?color=black) | Kc6 (57%) counts as right, but Ke7 (63%) is better |
| 1600 | 5 | [Black to move](https://lichess.org/analysis/standard/r6r/3kpp1p/7n/5p2/1pNq4/PK1P1P2/8/R1Q1R3_b_-_-_0_27?color=black) | Qxd3+ (53%) is nearly as good, so the answer is not clear cut |
| 1600 | 20 | [White to move](https://lichess.org/analysis/standard/2kr1b1r/pppbq1pp/B7/4pQ2/8/8/PPP2PPP/RN2R1K1_w_-_-_0_15?color=white) | Qf3 (34%) counts as right, but Qe4 (43%) is better |
| 1800 | 4 | [Black to move](https://lichess.org/analysis/standard/8/8/7p/1Np5/P2n1p2/3k4/5PK1/8_b_-_-_0_45?color=black) | Ne6 (83%) is as good too |
| 1800 | 6 | [White to move](https://lichess.org/analysis/standard/3n4/p5pk/3B2rp/4Pp2/P2QpP2/7P/2q3PK/5R2_w_-_-_0_30?color=white) | Rg1 (34%) is nearly as good, so the answer is not clear cut |
| 1800 | 17 | [Black to move](https://lichess.org/analysis/standard/4r1k1/pp1br2p/6pP/2PQP1q1/6n1/3B2R1/PP4P1/1K3R2_b_-_-_0_33?color=black) | Kh8 (73%) counts as right, but Be6 (80%) is better |
| 2000 | 1 | [Black to move](https://lichess.org/analysis/standard/7K/8/8/8/3p4/p7/2k5/4R3_b_-_-_0_49?color=black) | d3 (74%) counts as right, but a2 (98%) is better |
| 2000 | 7 | [Black to move](https://lichess.org/analysis/standard/8/p7/1pp5/5p2/PPKPk3/8/5P2/8_b_-_-_0_41?color=black) | a5 (49%) is as good too |
