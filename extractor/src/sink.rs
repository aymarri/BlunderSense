//! Writes rows to Parquet, which Polars, DuckDB and pandas all read directly.

use std::fs::File;
use std::path::Path;
use std::sync::Arc;

use anyhow::Result;
use arrow::array::{
    ArrayRef, BooleanArray, FixedSizeBinaryArray, Float32Array, Float64Array, Int8Array,
    Int16Array, RecordBatch, StringArray, UInt8Array, UInt16Array, UInt32Array, UInt64Array,
};
use arrow::datatypes::{DataType, Field, Schema};
use parquet::arrow::ArrowWriter;
use parquet::basic::{Compression, ZstdLevel};
use parquet::file::properties::WriterProperties;

use crate::game::Row;

pub struct Sink {
    file: File,
    writer: Option<ArrowWriter<File>>,
    pub rows: u64,
}

impl Sink {
    pub fn create(path: &Path) -> Result<Sink> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        Ok(Sink {
            file: File::create(path)?,
            writer: None,
            rows: 0,
        })
    }

    pub fn write(&mut self, rows: &[Row]) -> Result<()> {
        self.put(to_batch(rows)?)
    }

    /// The same, with more columns, for example the chance of a typical player for every row.
    pub fn write_with(&mut self, rows: &[Row], more: Vec<(&str, Vec<f64>)>) -> Result<()> {
        let batch = to_batch(rows)?;
        let mut columns: Vec<_> = batch.schema().fields().iter().cloned().collect();
        let mut values = batch.columns().to_vec();
        for (name, numbers) in more {
            columns.push(Arc::new(Field::new(name, DataType::Float64, false)));
            values.push(Arc::new(Float64Array::from(numbers)));
        }
        let schema = Arc::new(Schema::new(columns));
        self.put(RecordBatch::try_new(schema, values)?)
    }

    fn put(&mut self, batch: RecordBatch) -> Result<()> {
        if self.writer.is_none() {
            let props = WriterProperties::builder()
                .set_compression(Compression::ZSTD(ZstdLevel::try_new(3)?))
                .build();
            self.writer = Some(ArrowWriter::try_new(
                self.file.try_clone()?,
                batch.schema(),
                Some(props),
            )?);
        }
        self.writer.as_mut().expect("just created").write(&batch)?;
        self.rows += batch.num_rows() as u64;
        Ok(())
    }

    /// Always leaves a valid file behind, even when no game qualified.
    pub fn finish(mut self) -> Result<u64> {
        if self.writer.is_none() {
            self.write(&[])?;
        }
        self.writer.take().expect("writer exists").close()?;
        Ok(self.rows)
    }
}

pub fn to_batch(rows: &[Row]) -> Result<RecordBatch> {
    macro_rules! column {
        ($array:ty, $get:expr) => {
            Arc::new(<$array>::from_iter_values(rows.iter().map($get))) as ArrayRef
        };
    }
    macro_rules! flag {
        ($get:expr) => {
            Arc::new(BooleanArray::from(
                rows.iter().map($get).collect::<Vec<bool>>(),
            )) as ArrayRef
        };
    }
    let boards: Vec<u8> = rows.iter().flat_map(|r| r.features.board).collect();
    let attacks: Vec<u8> = rows.iter().flat_map(|r| r.outlook.attacks).collect();
    let attacks = Arc::new(FixedSizeBinaryArray::try_new(32, attacks.into(), None)?) as ArrayRef;
    let board = Arc::new(FixedSizeBinaryArray::try_new(32, boards.into(), None)?) as ArrayRef;

    Ok(RecordBatch::try_from_iter([
        ("game_id", column!(StringArray, |r| r.game_id.as_str())),
        ("date", column!(UInt32Array, |r| r.date)),
        ("ply", column!(UInt16Array, |r| r.ply)),
        ("white_to_move", flag!(|r| r.white_to_move)),
        ("mover_id", column!(UInt64Array, |r| r.mover_id)),
        ("opp_id", column!(UInt64Array, |r| r.opp_id)),
        ("mover_rating", column!(UInt16Array, |r| r.mover_rating)),
        ("opp_rating", column!(UInt16Array, |r| r.opp_rating)),
        ("base_s", column!(UInt16Array, |r| r.base_s)),
        ("inc_s", column!(UInt16Array, |r| r.inc_s)),
        ("clock_s", column!(UInt16Array, |r| r.clock_s)),
        ("opp_clock_s", column!(UInt16Array, |r| r.opp_clock_s)),
        ("eval_cp", column!(Int16Array, |r| r.eval_cp)),
        ("eval_is_mate", flag!(|r| r.eval_is_mate)),
        ("win_before", column!(Float32Array, |r| r.win_before)),
        ("prev_opp_drop", column!(Float32Array, |r| r.prev_opp_drop)),
        ("prev_own_drop", column!(Float32Array, |r| r.prev_own_drop)),
        ("board", board),
        ("castling", column!(UInt8Array, |r| r.features.castling)),
        ("ep_file", column!(UInt8Array, |r| r.features.ep_file)),
        ("in_check", flag!(|r| r.features.in_check)),
        (
            "legal_moves",
            column!(UInt8Array, |r| r.features.legal_moves),
        ),
        (
            "legal_captures",
            column!(UInt8Array, |r| r.features.legal_captures),
        ),
        (
            "legal_checks",
            column!(UInt8Array, |r| r.features.legal_checks),
        ),
        (
            "own_material",
            column!(UInt8Array, |r| r.features.own_material),
        ),
        (
            "opp_material",
            column!(UInt8Array, |r| r.features.opp_material),
        ),
        (
            "pieces_left",
            column!(UInt8Array, |r| r.features.pieces_left),
        ),
        (
            "own_hanging",
            column!(UInt8Array, |r| r.features.own_hanging),
        ),
        (
            "opp_hanging",
            column!(UInt8Array, |r| r.features.opp_hanging),
        ),
        ("attacks", attacks),
        ("best_gain", column!(Int8Array, |r| r.outlook.best_gain)),
        ("next_gain", column!(Int8Array, |r| r.outlook.next_gain)),
        (
            "average_loss",
            column!(Float32Array, |r| r.outlook.average_loss),
        ),
        ("best_moves", column!(UInt8Array, |r| r.outlook.best_moves)),
        ("bad_moves", column!(UInt8Array, |r| r.outlook.bad_moves)),
        ("threat", column!(UInt8Array, |r| r.outlook.threat)),
        ("threats", column!(UInt8Array, |r| r.outlook.threats)),
        ("own_pinned", column!(UInt8Array, |r| r.outlook.own_pinned)),
        ("opp_pinned", column!(UInt8Array, |r| r.outlook.opp_pinned)),
        (
            "own_king_attacks",
            column!(UInt8Array, |r| r.outlook.own_king_attacks),
        ),
        (
            "opp_king_attacks",
            column!(UInt8Array, |r| r.outlook.opp_king_attacks),
        ),
        ("own_passed", column!(UInt8Array, |r| r.outlook.own_passed)),
        ("opp_passed", column!(UInt8Array, |r| r.outlook.opp_passed)),
        ("last_from", column!(UInt8Array, |r| r.outlook.last_from)),
        ("last_to", column!(UInt8Array, |r| r.outlook.last_to)),
        ("last_took", column!(UInt8Array, |r| r.outlook.last_took)),
        ("take_back", column!(UInt8Array, |r| r.outlook.take_back)),
        ("own_boxed_in", flag!(|r| r.outlook.own_boxed_in)),
        ("opp_boxed_in", flag!(|r| r.outlook.opp_boxed_in)),
        ("own_slips", column!(UInt8Array, |r| r.own_slips)),
        ("opp_slips", column!(UInt8Array, |r| r.opp_slips)),
        ("own_lost", column!(Float32Array, |r| r.own_lost)),
        ("opp_lost", column!(Float32Array, |r| r.opp_lost)),
        (
            "opp_last_spent_s",
            column!(UInt16Array, |r| r.opp_last_spent_s),
        ),
        (
            "own_last_spent_s",
            column!(UInt16Array, |r| r.own_last_spent_s),
        ),
        ("has_mate_in_1", flag!(|r| r.features.has_mate_in_1)),
        ("faces_mate_in_1", flag!(|r| r.features.faces_mate_in_1)),
        ("after_win", column!(Float32Array, |r| r.after_win)),
        ("after_drop", column!(Float32Array, |r| r.after_drop)),
        ("after_mark", column!(UInt8Array, |r| r.after_mark)),
        ("played_from", column!(UInt8Array, |r| r.played_from)),
        ("played_to", column!(UInt8Array, |r| r.played_to)),
        ("spent_s", column!(Int16Array, |r| r.spent_s)),
        ("situations", column!(UInt32Array, |r| r.situations)),
        ("after_ways", column!(UInt32Array, |r| r.after_ways)),
    ])?)
}
