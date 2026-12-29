//! Eight caller-owned opaque slots, one nibble per slot; least significant is newest.
//! No allocation, shared memory, task text, desktop target or authorization.
const INVALID: u32 = u32::MAX;

/// 1: push ID 1..=8; 2: pop; 3: peek. Pop and peek take no ID (zero).
/// Push/pop return a new state, peek the current ID; INVALID never changes the caller's state.
#[unsafe(no_mangle)]
pub extern "C" fn agenda_step(state: u32, op: u32, id: u32) -> u32 {
    let mut rest = state;
    let mut used = 0u32;
    while rest != 0 {
        let slot = rest & 15;
        if !(1..=8).contains(&slot) || used & (1 << slot) != 0 {
            return INVALID;
        }
        used |= 1 << slot;
        rest >>= 4;
    }
    match (op, id) {
        (1, 1..=8) if state >> 28 == 0 && used & (1 << id) == 0 => (state << 4) | id,
        (2, 0) if state != 0 => state >> 4,
        (3, 0) if state != 0 => state & 15,
        _ => INVALID,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eight_slots_including_high_bit_are_popped_in_reverse_order() {
        let mut state = 0;
        for id in (1..=8).rev() {
            state = agenda_step(state, 1, id);
        }
        assert_eq!(state, 0x8765_4321);
        assert_eq!(agenda_step(state, 1, 2), INVALID);
        for id in 1..=8 {
            assert_eq!(agenda_step(state, 3, 0), id);
            state = agenda_step(state, 2, 0);
        }
        assert_eq!(state, 0);
        assert_eq!(agenda_step(state, 2, 0), INVALID);
        assert_eq!(agenda_step(state, 3, 0), INVALID);
    }

    #[test]
    fn rejects_holes_duplicates_unknown_ids_and_extra_arguments() {
        for state in [0x10, 0x101, 0x11, 0x19, 0x1123, 0xffff_ffff] {
            for (op, id) in [(1, 3), (2, 0), (3, 0)] {
                assert_eq!(agenda_step(state, op, id), INVALID);
            }
        }
        for (op, id) in [(1, 0), (1, 2), (1, 9), (2, 1), (3, 4), (0, 1)] {
            assert_eq!(agenda_step(0x12, op, id), INVALID);
        }
    }
}
