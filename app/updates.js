const { translate } = require("./i18n");
const repository = "stefanoromang/parachute";
const releasePage = "https://github.com/" + repository + "/releases/latest";
const catalog =
  "https://api.github.com/repos/" + repository + "/releases?per_page=30";
const versionPattern = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
function newer(a, b) {
  const before = b.split(".").map(Number);
  const after = a.split(".").map(Number);
  for (let i = 0; i < 3; i++)
    if (after[i] !== before[i]) return after[i] > before[i];
  return false;
}

// The newest release can target just one OS. Never offer a prerelease,
// downgrade, differently named asset, or a URL supplied by the renderer.
function findUpdate(releases, current, platform, arch) {
  if (!Array.isArray(releases) || !versionPattern.test(current))
    throw Error("Unexpected release data.");
  let best;
  for (const release of releases) {
    if (
      !release ||
      typeof release !== "object" ||
      release.draft ||
      release.prerelease ||
      typeof release.tag_name !== "string" ||
      !release.tag_name.startsWith("v") ||
      !Array.isArray(release.assets)
    )
      continue;
    const version = release.tag_name.slice(1);
    if (
      !versionPattern.test(version) ||
      !newer(version, best?.version ?? current)
    )
      continue;
    const assets = new Set(
      release.assets
        .filter((a) => a?.state === "uploaded" && typeof a.name === "string")
        .map((a) => a.name),
    );
    const target = {
      darwin: ["mac-" + arch + ".zip", "latest-mac.yml"],
      win32: ["win-" + arch + "-Setup.exe", "latest.yml"],
      linux: [
        "linux-" + arch + ".AppImage",
        arch === "x64" ? "latest-linux.yml" : "latest-linux-" + arch + ".yml",
      ],
    }[platform];
    if (!target) continue;
    const prefix = "Parachute-" + version + "-";
    const file = prefix + target[0];
    const manual =
      platform === "linux"
        ? prefix + "linux-" + arch + ".tar.gz"
        : platform === "darwin"
          ? prefix + "mac-" + arch + ".dmg"
          : file;
    if (!assets.has(file) && !assets.has(manual)) continue;
    best = {
      version,
      file,
      automatic: assets.has(file) && assets.has(target[1]),
    };
  }
  return best;
}

function verifyManifest(info, target) {
  if (
    info?.version !== target.version ||
    !Array.isArray(info.files) ||
    !info.files.some((f) => f?.url === target.file) ||
    info.files.some(
      (f) =>
        !f ||
        ![target.file, target.file.replace(/\.zip$/, ".dmg")].includes(f.url) ||
        typeof f.sha512 !== "string" ||
        !/^[a-zA-Z0-9+/]{86}==$/.test(f.sha512),
    )
  )
    throw Error("The update manifest does not match the release.");
}

function installsItself() {
  // Unsigned on Windows and self-signed on Mac: a copy that can't prove its publisher never replaces itself.
  return false;
}

class Updates {
  constructor({
    tr = (text, values) => translate("en", text, values),
    app,
    ask,
    shell,
    request = (...args) => fetch(...args),
    platform = process.platform,
    arch = process.arch,
    progress = () => {},
  }) {
    Object.assign(this, { tr, ask, shell, request, platform, arch, progress });
    this.current = app.getVersion();
  }
  // Older callers may still pass a saved daily preference. It grants nothing.
  schedule() {}
  check(manual) {
    if (manual !== true) return;
    return (this.checking ??= this.#check().finally(() => {
      this.checking = null;
      this.progress("");
    }));
  }
  async #latest() {
    const response = await this.request(catalog, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Parachute-update-check",
      },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error("Cannot reach GitHub Releases.");
    return findUpdate(
      await response.json(),
      this.current,
      this.platform,
      this.arch,
    );
  }
  async #check() {
    this.progress(this.tr("Checking for updates…"));
    let update;
    try {
      update = await this.#latest();
    } catch {
      await this.ask({
        title: this.tr("Couldn’t check for updates"),
        text: this.tr("Check your connection to GitHub and try again."),
      });
      return;
    }
    if (!update) {
      await this.ask({
        title: this.tr("Parachute is up to date"),
        text: this.tr(
          "You’re running {version}. No newer compatible download is available.",
          { version: this.current },
        ),
      });
      return;
    }
    const accepted = await this.ask({
      title: this.tr("Parachute {version} is available", {
        version: update.version,
      }),
      text: this.tr(
        "You’re running {version}. Open Parachute’s release page on GitHub?",
        { version: this.current },
      ),
      action: this.tr("View release"),
    });
    if (accepted === true) {
      try {
        await this.shell.openExternal(releasePage);
      } catch {
        await this.ask({
          title: this.tr("Couldn’t open the release page"),
          text: this.tr("Open this address in your browser: {url}", {
            url: releasePage,
          }),
        });
      }
    }
    return update.version;
  }
}
module.exports = { findUpdate, installsItself, verifyManifest, Updates };
