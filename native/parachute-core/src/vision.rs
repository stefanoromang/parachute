//! Read-only thumbnail comparison, adapted from BUADive's `cv_watch.rs`
//! at 0a22885a0c888431c1d8df4a6773a0abadc1bd56. No capture or frame history.
#![forbid(unsafe_code)]

const WIDTH: usize = 96;
const HEIGHT: usize = 54;
const TILE_W: usize = WIDTH / 8;
const TILE_H: usize = HEIGHT / 6;
const PIXELS: u32 = (WIDTH * HEIGHT) as u32;
const TILE_PIXELS: u32 = (TILE_W * TILE_H) as u32;
pub const FRAME_BYTES: usize = WIDTH * HEIGHT * 4;

#[inline]
fn luma(bgra: &[u8], pixel: usize) -> u32 {
    let i = pixel * 4;
    (77 * bgra[i + 2] as u32 + 150 * bgra[i + 1] as u32 + 29 * bgra[i] as u32) >> 8
}

// Upstream's centered gradient magnitude, not the full 3×3 Sobel operator.
#[inline]
fn edge(bgra: &[u8], pixel: usize) -> u32 {
    let dx = luma(bgra, pixel + 1).abs_diff(luma(bgra, pixel - 1));
    let dy = luma(bgra, pixel + WIDTH).abs_diff(luma(bgra, pixel - WIDTH));
    (dx + dy) >> 1
}

/// Whether two 96×54 row-major BGRA thumbnails meet BUADive's settled thresholds.
/// A quiet thumbnail says nothing about input targets or action outcomes.
pub fn settled(before: &[u8], after: &[u8]) -> bool {
    if before.len() != FRAME_BYTES || after.len() != FRAME_BYTES {
        return false;
    }
    if before == after {
        return true;
    }
    let (mut total_luma, mut total_edge) = (0, 0);
    for top in (0..HEIGHT).step_by(TILE_H) {
        for left in (0..WIDTH).step_by(TILE_W) {
            let (mut tile_luma, mut tile_edge) = (0, 0);
            for y in top..top + TILE_H {
                for x in left..left + TILE_W {
                    let i = y * WIDTH + x;
                    tile_luma += luma(before, i).abs_diff(luma(after, i));
                    // Both edge maps are zero at the border. Computing interior
                    // values in place avoids leaving extra images in Wasm memory.
                    if x > 0 && x + 1 < WIDTH && y > 0 && y + 1 < HEIGHT {
                        tile_edge += edge(before, i).abs_diff(edge(after, i));
                    }
                }
            }
            if tile_luma >= 7 * TILE_PIXELS || tile_edge >= 9 * TILE_PIXELS {
                return false;
            }
            total_luma += tile_luma;
            total_edge += tile_edge;
        }
    }
    // Means < 1.8 luma and < 2.2 edge across the whole thumbnail.
    total_luma * 10 < 18 * PIXELS && total_edge * 10 < 22 * PIXELS
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_shape_and_bgra_luma() {
        let dark = [0; FRAME_BYTES];
        let mut tile = dark;
        assert!(settled(&dark, &dark));
        assert!(!settled(&dark[..FRAME_BYTES - 1], &dark));
        assert!(!settled(&dark, &[0; FRAME_BYTES + 1]));
        for p in tile.chunks_exact_mut(4) {
            p[3] = 255;
        }
        assert!(settled(&dark, &tile));
        // 62 blue gives luma 7; the same value in fewer pixels stays below 7 on average.
        for y in 0..TILE_H {
            for x in 0..TILE_W {
                tile[(y * WIDTH + x) * 4] = 62;
            }
        }
        assert!(!settled(&dark, &tile));
        tile[0] = 0;
        assert!(settled(&dark, &tile));
    }

    #[test]
    fn faint_edges_and_global_drift() {
        let dark = [0; FRAME_BYTES];
        let mut dots = dark;
        // Four sparse dots: average brightness change 5.56 (<7), edge change 11.11 (≥9).
        for (x, y) in [(3, 3), (8, 3), (3, 6), (8, 6)] {
            let i = (y * WIDTH + x) * 4;
            dots[i..i + 3].fill(150);
        }
        assert!(!settled(&dark, &dots));
        assert!(settled(&dark, &[1; FRAME_BYTES]));
        assert!(!settled(&dark, &[2; FRAME_BYTES]));
        // One dot per tile: each tile is quiet, global luma 1.5 but global edge 3.0.
        dots.fill(0);
        for y in (3..HEIGHT).step_by(TILE_H) {
            for x in (3..WIDTH).step_by(TILE_W) {
                let i = (y * WIDTH + x) * 4;
                dots[i..i + 3].fill(162);
            }
        }
        assert!(!settled(&dark, &dots));
    }
}
