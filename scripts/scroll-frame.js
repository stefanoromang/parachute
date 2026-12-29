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

function checkPixels(frame, closedPlainList = false) {
  if (
    frame?.width !== width ||
    frame.height !== height ||
    frame.bytes?.length !== width * height * 4
  )
    throw Error("Missing or wrong-size scroll bitmap");
  const { bytes } = frame;
  if (closedPlainList) {
    // This one negative really removes the last visible element. Its freshly
    // rendered #246 backdrop must fill the frame, not merely look different.
    let bad = 0,
      first,
      left = width,
      top = height,
      right = -1,
      bottom = -1;
    for (let p = 0; p < bytes.length; p += 4)
      if (
        bytes[p + 3] !== 255 ||
        Math.abs(bytes[p] - 102) > 3 ||
        Math.abs(bytes[p + 1] - 68) > 3 ||
        Math.abs(bytes[p + 2] - 34) > 3
      ) {
        const x = (p / 4) % width,
          y = Math.floor(p / 4 / width);
        if (!bad++) first = `${x},${y}:${[...bytes.subarray(p, p + 4)]}`;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = y;
      }
    if (bad)
      throw Error(
        `backdrop: bad=${bad}/${width * height} bounds=${left},${top}-${right},${bottom} first=${first} expected=102,68,34,255`,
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

module.exports = { viewport, bounded, checkPixels, screenshot };
