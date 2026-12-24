//! The door between JavaScript and `blundersense_extractor::web`.
//!
//! Text crosses as UTF-8 bytes in the module's own memory. JavaScript asks for room with `room`,
//! writes a request there, calls `ask`, and reads the answer: four bytes of length, then the text.

use std::cell::RefCell;

use blundersense_extractor::{judge::Judge, web};

thread_local! {
    static JUDGE: RefCell<Option<Judge>> = const { RefCell::new(None) };
    static ANSWER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Room for `len` bytes. The next `load` or `ask` with this pointer takes it back.
#[unsafe(no_mangle)]
pub extern "C" fn room(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
}

/// # Safety
/// `at` must come from `room` with the same `len`, and may be used only once.
unsafe fn take(at: *mut u8, len: usize) -> Box<[u8]> {
    unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(at, len)) }
}

/// Reads the model. Returns 1 when it is usable.
///
/// # Safety
/// See `take`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn load(at: *mut u8, len: usize) -> u32 {
    let judge = Judge::read(&unsafe { take(at, len) });
    let good = judge.is_some();
    JUDGE.set(judge);
    good.into()
}

/// Adds the small models for habits, after `load`. Returns 1 when they are usable.
///
/// # Safety
/// See `take`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn load_habits(at: *mut u8, len: usize) -> u32 {
    let bytes = unsafe { take(at, len) };
    let good = JUDGE.with_borrow_mut(|judge| judge.as_mut().is_some_and(|j| j.read_habits(&bytes)));
    good.into()
}

/// Answers one JSON request. The answer stays valid until the next call.
///
/// # Safety
/// See `take`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ask(at: *mut u8, len: usize) -> *const u8 {
    let bytes = unsafe { take(at, len) };
    let request = std::str::from_utf8(&bytes).unwrap_or_default();
    let text = JUDGE.with_borrow(|judge| web::answer(judge.as_ref(), request));
    ANSWER.with_borrow_mut(|answer| {
        answer.clear();
        answer.extend((text.len() as u32).to_le_bytes());
        answer.extend(text.as_bytes());
        answer.as_ptr()
    })
}
