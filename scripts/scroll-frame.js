// Test fixture only: CDP is attached to one local, generated page, never the desktop.
const viewport = {
  width: 1152,
  height: 648,
  deviceScaleFactor: 1.25,
  mobile: false,
};
const width = 1440,
  height = 810;

async function bounded(stage, read) {
  let timer;
  try {
    return await Promise.race([
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("timed out")), 8000);
      }),
      read(),
    ]);
  } catch (error) {
    throw Error(`${stage}: ${error.message.slice(0, 200)}`);
  } finally {
    clearTimeout(timer);
  }
}

function bitmap(frame) {
  if (
    frame?.width !== width ||
    frame.height !== height ||
    frame.bytes?.length !== width * height * 4
  )
    throw Error("Missing or wrong-size scroll bitmap");
  return frame.bytes;
}

// Color-managed PNG -> JPEG -> native BGRA. Validate the renderer's own #246
// outside the open list; a white/black/transparent frame cannot calibrate itself.
function backdrop(frame, box) {
  const bytes = bitmap(frame);
  function pixel(x, y) {
    const p = 4 * (y * width + x);
    return bytes.subarray(p, p + 4);
  }
  const ref = Buffer.from(pixel(32, 32));
  const [b, g, r, a] = ref;
  // This checks the calibration source, not the +/-3 final-pixel tolerance.
  if (!(a === 255 && r > 0 && r < 80 && g - r >= 12 && b - g >= 12 && b < 160))
    throw Error(`Invalid #246 reference BGRA=${[...ref]}`);
  for (const x of [32, width - 33])
    for (const y of [32, height - 33])
      if (!ref.equals(pixel(x, y)))
        throw Error(
          `Inconsistent #246 reference at ${x},${y}: ${[...pixel(x, y)]} vs ${[...ref]}`,
        );
  for (const dx of [0.7, 0.9]) {
    const x = Math.floor((box.x + box.w * dx) * width),
      y = Math.floor((box.y + box.h * 0.5) * height);
    const [b, g, r, a] = pixel(x, y);
    if (a !== 255 || Math.min(b, g, r) < 240)
      throw Error(
        `Missing visible white list at ${x},${y}: ${b},${g},${r},${a}`,
      );
  }
  return ref;
}

function checkPixels(frame, backdropRef) {
  const bytes = bitmap(frame);
  if (backdropRef) {
    if (
      !Buffer.isBuffer(backdropRef) ||
      backdropRef.length !== 4 ||
      backdropRef[3] !== 255
    )
      throw Error("Invalid backdrop reference");
    let bad = 0,
      first,
      left = width,
      top = height,
      right = -1,
      bottom = -1;
    for (let p = 0; p < bytes.length; p += 4)
      if (
        bytes[p + 3] !== 255 ||
        Math.abs(bytes[p] - backdropRef[0]) > 3 ||
        Math.abs(bytes[p + 1] - backdropRef[1]) > 3 ||
        Math.abs(bytes[p + 2] - backdropRef[2]) > 3
      ) {
        const x = (p / 4) % width,
          y = Math.floor(p / 4 / width);
        if (bad++ === 0) first = `${x},${y}:${[...bytes.subarray(p, p + 4)]}`;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = y;
      }
    if (bad)
      throw Error(
        `backdrop: bad=${bad}/${width * height} bounds=${left},${top}-${right},${bottom} first=${first} expected=${[...backdropRef]}`,
      );
    return;
  }
  const pixel = (p) => bytes.readUInt32LE(p) & 0xffffff;
  const reference = pixel((32 * width + 32) * 4);
  // Exclude the scrollbar and window edges. Every fixture has content inside them.
  for (let y = 32; y < height - 32; y += 3)
    for (let x = 32; x < width - 32; x += 3) {
      const p = (y * width + x) * 4;
      if (bytes[p + 3] === 255 && pixel(p) !== reference) return;
    }
  throw Error("Blank scroll bitmap");
}

async function screenshot(contents, nativeImage) {
  const { data } = await contents.debugger.sendCommand(
    "Page.captureScreenshot",
    {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false,
      optimizeForSpeed: true,
    },
  );
  const image = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
  const size = image.getSize();
  if (image.isEmpty() || size.width !== width || size.height !== height)
    throw Error(
      `Expected ${width}x${height} viewport, received ${size.width}x${size.height}`,
    );
  return image;
}

module.exports = { viewport, bounded, backdrop, checkPixels, screenshot };
