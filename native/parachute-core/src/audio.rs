//! Parachute's PCM16LE mean-square meter; the host divides once per complete clip.
#![forbid(unsafe_code)]

/// Sum each sample's squared amplitude up to `ceiling` (`+∞` for no clipping).
/// Adding chunk sums can round fractional ceilings differently from a single pass.
/// Speech only caps individual 20 ms frames; whole phrases are metered uncapped.
pub fn power_sum(bytes: &[u8], ceiling: f64) -> f64 {
    let (samples, tail) = bytes.as_chunks::<2>();
    if !tail.is_empty() {
        return f64::NAN;
    }
    let mut sum = 0.0;
    for &pair in samples {
        let sample = f64::from(i16::from_le_bytes(pair));
        let square = sample * sample;
        // Like JS Math.min, propagate a NaN ceiling rather than ignoring it.
        sum += if square < ceiling { square } else { ceiling };
    }
    sum
}

#[cfg(test)]
mod tests {
    use super::power_sum;

    #[test]
    fn signed_little_endian_peaks_are_squared_before_clipping() {
        let bytes = [0, 128, 255, 127, 255, 255, 2, 1]; // -32768, 32767, -1, 258
        assert_eq!(power_sum(&bytes, f64::INFINITY), 2_147_484_678.0);
        assert_eq!(power_sum(&bytes, 12.25), 37.75);
        assert_eq!(power_sum(&bytes, 0.0), 0.0);
    }

    #[test]
    fn a_missing_half_sample_is_not_silence() {
        assert_eq!(power_sum(&[], f64::INFINITY), 0.0);
        assert!(power_sum(&[1, 0, 2], f64::INFINITY).is_nan());
        assert!(power_sum(&[1, 0], f64::NAN).is_nan());
    }
}
