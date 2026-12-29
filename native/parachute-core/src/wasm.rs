//! The synchronous, import-free Wasm module owns its scratch memory. Callers supply
//! lengths, never pointers. Only the trusted main process sees the underlying memory.
use super::{guide_allows, matches_state, observe_gone, vision};
use core::{ptr, slice, str};

const TEXT_CAPACITY: usize = 1024;
static mut TEXT: [u8; TEXT_CAPACITY] = [0; TEXT_CAPACITY];
static mut FRAMES: [[u8; vision::FRAME_BYTES]; 2] = [[0; vision::FRAME_BYTES]; 2];

#[unsafe(no_mangle)]
pub extern "C" fn core_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn text_buffer() -> *mut u8 {
    ptr::addr_of_mut!(TEXT).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn frame_buffers() -> *mut u8 {
    ptr::addr_of_mut!(FRAMES).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn frame_bytes() -> u32 {
    vision::FRAME_BYTES as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn frames_settled() -> u32 {
    // Both arrays live in this instance. No pointers or dimensions come from the host.
    let frames = unsafe { &*ptr::addr_of!(FRAMES) };
    u32::from(vision::settled(&frames[0], &frames[1]))
}

#[unsafe(no_mangle)]
pub extern "C" fn pcm_power_sum(length: usize, ceiling: f64) -> f64 {
    if length > 2 * vision::FRAME_BYTES {
        return f64::NAN;
    }
    // Reuse the fixed host input area. It is never retained by the native meter.
    let bytes = unsafe { slice::from_raw_parts(ptr::addr_of!(FRAMES).cast::<u8>(), length) };
    super::audio::power_sum(bytes, ceiling)
}

// No Wasm threads, host imports, callbacks or retained input references. The JS
// bridge may write only before this call and clears its view immediately afterward.
fn with_text(length: usize, read: impl FnOnce(&str) -> u32) -> u32 {
    if length > TEXT_CAPACITY {
        return 0;
    }
    let bytes = unsafe { slice::from_raw_parts(ptr::addr_of!(TEXT).cast::<u8>(), length) };
    str::from_utf8(bytes).map_or(0, read)
}

#[unsafe(no_mangle)]
pub extern "C" fn guide_action(length: usize) -> u32 {
    with_text(length, |s| u32::from(guide_allows(s)))
}

#[unsafe(no_mangle)]
pub extern "C" fn local_shortcut(lang: u32, length: usize) -> u32 {
    with_text(length, |s| super::phrases::shortcut(lang, s))
}

#[unsafe(no_mangle)]
pub extern "C" fn control_state(length: usize, value: u32) -> u32 {
    let actual = match value {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    };
    with_text(length, |s| {
        u32::from(
            s.split_once('\0')
                .is_some_and(|(role, label)| matches_state(role, label, actual)),
        )
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn gone_observation(seen: u32, matches: u32) -> u32 {
    match seen {
        0 | 1 => observe_gone(seen == 1, matches) as u32,
        _ => super::Gone::Ambiguous as u32,
    }
}
