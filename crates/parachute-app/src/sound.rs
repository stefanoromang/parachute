//! Parachute's interface sounds: very soft, generated in code, one scale. The recipes, levels and
//! manners are the Signature Kit's (section 10): soft attack, short decay, sine or triangle only,
//! every pitch from D major pentatonic, a low-pass at 2.4 kHz, and a master gain of one half.

/// The moments that make a sound. Hover, focus, typing and scrolling never do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Sound {
    /// A button is pressed.
    Press,
    /// A tab, segment or switch changes.
    Toggle,
    /// A menu opens, or closes.
    Open,
    Close,
    /// A question appears.
    Dialog,
    /// An action finished.
    Success,
    /// Something failed. Always shown on screen as well.
    Error,
}

/// Samples a second. Every sound is rendered once at this rate, mono.
pub const RATE: u32 = 48_000;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Wave {
    Sine,
    Triangle,
}

/// One note: an oscillator through a gain envelope. Linear attack to `peak`, then an exponential
/// decay to silence.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Note {
    pub wave: Wave,
    /// Pitch at the start and at the end, in Hz. The same for a steady note.
    pub from: f32,
    pub to: f32,
    pub start_ms: f32,
    pub attack_ms: f32,
    pub decay_ms: f32,
    pub peak: f32,
}

const fn note(wave: Wave, hz: f32, start_ms: f32, attack_ms: f32, decay_ms: f32, peak: f32) -> Note {
    Note { wave, from: hz, to: hz, start_ms, attack_ms, decay_ms, peak }
}

// D major pentatonic.
const D4: f32 = 293.66;
const E4: f32 = 329.63;
const FS4: f32 = 369.99;
const A4: f32 = 440.0;
const D5: f32 = 587.33;
const E5: f32 = 659.25;
const FS5: f32 = 739.99;
const A5: f32 = 880.0;

/// The notes of each sound, as the Signature Kit writes them.
pub fn recipe(sound: Sound) -> &'static [Note] {
    use Wave::{Sine, Triangle};
    const PRESS: &[Note] = &[Note { wave: Triangle, from: A4, to: FS4, start_ms: 0., attack_ms: 4., decay_ms: 70., peak: 0.06 }];
    const TOGGLE: &[Note] = &[note(Sine, E5, 0., 5., 60., 0.05)];
    const OPEN: &[Note] = &[note(Sine, D5, 0., 6., 70., 0.04), note(Sine, A5, 45., 6., 90., 0.04)];
    const CLOSE: &[Note] = &[note(Sine, A5, 0., 6., 60., 0.035), note(Sine, D5, 40., 6., 80., 0.035)];
    const DIALOG: &[Note] = &[note(Sine, D4, 0., 12., 260., 0.045), note(Sine, A4, 0., 12., 260., 0.035)];
    const SUCCESS: &[Note] =
        &[note(Sine, D5, 0., 6., 160., 0.045), note(Sine, FS5, 60., 6., 160., 0.045), note(Sine, A5, 120., 6., 200., 0.045)];
    const ERROR: &[Note] = &[note(Triangle, E4, 0., 8., 130., 0.06), note(Triangle, D4, 110., 8., 160., 0.06)];
    match sound {
        Sound::Press => PRESS,
        Sound::Toggle => TOGGLE,
        Sound::Open => OPEN,
        Sound::Close => CLOSE,
        Sound::Dialog => DIALOG,
        Sound::Success => SUCCESS,
        Sound::Error => ERROR,
    }
}

/// How far the envelope has fallen when a note's decay time is over: effectively silent.
const DECAY_FLOOR: f32 = 0.001;
/// The low-pass that takes the harsh highs off.
const LOW_PASS_HZ: f32 = 2400.;

/// How loud each sound peaks, in dBFS at full system volume: the levels Stefano approved in the
/// Signature Kit (section 10.2). The kit reaches them through a browser limiter with makeup gain;
/// here each sound is rendered from its recipe and then set to its level directly, so what plays
/// is the approved loudness on every system.
pub const fn peak_dbfs(sound: Sound) -> f32 {
    match sound {
        Sound::Press => -28.9,
        Sound::Toggle => -29.6,
        Sound::Open => -23.2,
        Sound::Close => -25.2,
        Sound::Dialog => -23.0,
        Sound::Success => -20.7,
        Sound::Error => -18.9,
    }
}

/// The sound as mono samples at [`RATE`], between -1 and 1. Starts and ends in silence.
pub fn render(sound: Sound) -> Vec<f32> {
    let notes = recipe(sound);
    let rate = RATE as f32;
    let end_ms = notes.iter().map(|n| n.start_ms + n.attack_ms + n.decay_ms).fold(0., f32::max) + 8.;
    let mut out = vec![0f32; (end_ms / 1000. * rate) as usize];
    for n in notes {
        let (start, attack, decay) = (n.start_ms / 1000. * rate, n.attack_ms / 1000. * rate, n.decay_ms / 1000. * rate);
        let mut phase = 0f32;
        for (i, sample) in out.iter_mut().enumerate().skip(start as usize) {
            let t = i as f32 - start;
            if t > attack + decay {
                break;
            }
            let gain = if t < attack { n.peak * t / attack } else { n.peak * DECAY_FLOOR.powf((t - attack) / decay) };
            let along = (t / (attack + decay)).min(1.);
            phase = (phase + (n.from + (n.to - n.from) * along) / rate).fract();
            let wave = match n.wave {
                Wave::Sine => (phase * std::f32::consts::TAU).sin(),
                Wave::Triangle => 4. * (phase - 0.5).abs() - 1.,
            };
            *sample += wave * gain;
        }
    }
    // Low-pass, 12 dB an octave (two one-pole stages).
    let k = 1. - (-std::f32::consts::TAU * LOW_PASS_HZ / rate).exp();
    let (mut a, mut b) = (0f32, 0f32);
    for sample in &mut out {
        a += k * (*sample - a);
        b += k * (a - b);
        *sample = b;
    }
    // Set to the approved level. A sound can only be made quieter than full scale, never clipped.
    let loudest = out.iter().fold(0f32, |m, s| m.max(s.abs()));
    if loudest > 0. {
        let gain = 10f32.powf(peak_dbfs(sound) / 20.) / loudest;
        for sample in &mut out {
            *sample *= gain;
        }
    }
    // A short fade at the very end, so the last sample is silence whatever the filter holds.
    let fade = (0.004 * rate) as usize;
    let len = out.len();
    for (i, sample) in out.iter_mut().rev().take(fade).enumerate() {
        *sample *= i as f32 / fade as f32;
    }
    debug_assert!(len == out.len());
    out
}

/// What the app can see of itself at one moment. Two of these, before and after, decide the sound:
/// the screens are not touched, and a change made by a press, a key or the voice sounds the same.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Seen {
    /// Which main page is open, and which tab inside it.
    pub page: u8,
    pub tab: u8,
    /// Every on/off setting, one bit each.
    pub switches: u64,
    pub menu_open: bool,
    /// A question is waiting for an answer.
    pub question: bool,
    /// The result on screen: whether it worked, and a mark that changes with each new result.
    pub result: Option<(bool, u64)>,
    /// The latest task: a mark that is different for each task, and how it stands.
    pub task: Option<(u64, Ended)>,
    /// How many times a control has been pressed.
    pub presses: u32,
    /// How many requests have been sent. Sending also opens Timeline, and is still one press.
    pub sent: u32,
}

/// How the latest task stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ended {
    Running,
    Worked,
    Failed,
    /// The person pressed Stop. Their own action, so it makes no result sound.
    Stopped,
}

/// The one sound for the change from `before` to `after`, or none. One action makes one sound.
pub fn sound_for(before: &Seen, after: &Seen) -> Option<Sound> {
    // A new result outranks everything: it is what the person is waiting for.
    if after.result != before.result {
        if let Some((worked, _)) = after.result {
            return Some(if worked { Sound::Success } else { Sound::Error });
        }
    }
    // A task that ended by itself. One that is running, or that the person stopped, is quiet.
    if after.task != before.task {
        match after.task {
            Some((_, Ended::Worked)) => return Some(Sound::Success),
            Some((_, Ended::Failed)) => return Some(Sound::Error),
            _ => {}
        }
    }
    if after.question && !before.question {
        return Some(Sound::Dialog);
    }
    if after.menu_open != before.menu_open {
        return Some(if after.menu_open { Sound::Open } else { Sound::Close });
    }
    // Sending a request is a press, though it also opens Timeline.
    if after.sent != before.sent {
        return Some(Sound::Press);
    }
    if after.switches != before.switches || after.tab != before.tab || after.page != before.page {
        return Some(Sound::Toggle);
    }
    // A control was pressed and nothing above answered it.
    if after.presses != before.presses {
        return Some(Sound::Press);
    }
    None
}

/// Where sound goes. The app has one real output; tests use a recorder, so tests are silent.
pub trait Output: Send + Sync {
    fn play(&self, samples: std::sync::Arc<[f32]>);
    /// Stop whatever is playing now.
    fn hush(&self) {}
}

/// When a sound may play (Signature Kit, 10.3 and 10.5).
pub struct Manners {
    out: std::sync::Arc<dyn Output>,
    /// Sound stays locked until the person's first press or key.
    unlocked: bool,
    last_ms: Option<u64>,
    last_by: std::collections::HashMap<Sound, u64>,
    cache: std::collections::HashMap<Sound, std::sync::Arc<[f32]>>,
}

/// Any two sounds are at least this far apart, and the same sound waits longer to repeat.
const GAP_MS: u64 = 40;
const REPEAT_MS: u64 = 90;

impl Manners {
    pub fn new(out: std::sync::Arc<dyn Output>) -> Self {
        Self { out, unlocked: false, last_ms: None, last_by: Default::default(), cache: Default::default() }
    }

    /// Stops whatever is playing: the microphone is open, or about to be.
    pub fn hush(&self) {
        self.out.hush();
    }

    /// The person pressed or typed something. From now on sounds may play.
    pub fn first_action(&mut self) {
        self.unlocked = true;
    }

    /// Plays `sound` at `now_ms` if the Sound switch is on and the manners allow it. Says whether
    /// it played. Sound is never the only signal, so a refusal here loses no information.
    pub fn play(&mut self, sound: Sound, now_ms: u64, sound_on: bool) -> bool {
        if !sound_on || !self.unlocked {
            return false;
        }
        if self.last_ms.is_some_and(|last| now_ms < last + GAP_MS) {
            return false;
        }
        if self.last_by.get(&sound).is_some_and(|last| now_ms < last + REPEAT_MS) {
            return false;
        }
        self.last_ms = Some(now_ms);
        self.last_by.insert(sound, now_ms);
        let samples = self.cache.entry(sound).or_insert_with(|| render(sound).into()).clone();
        self.out.play(samples);
        true
    }

    #[cfg(test)]
    fn rendered(&self) -> usize {
        self.cache.len()
    }
}

/// The recorded lines, in the voice Stefano chose. Exact words, never a computer voice.
///
/// His standard has four: these two, and "Downloading Data in PDF" and "Downloading Data File".
/// This app has no PDF or CSV download, so those two recordings are not bundled; they come with
/// the action that needs them (Activity export), from `My Standards/voice/clips`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Spoken {
    Dark,
    Light,
}

impl Spoken {
    /// What the voice says. The same words are shown on screen whenever the clip plays.
    pub const fn words(self) -> &'static str {
        match self {
            Spoken::Dark => "Dark Mode Activated",
            Spoken::Light => "Light Mode Activated",
        }
    }

    /// The recording as Stefano supplied it (mono, 24 kHz, 16-bit), bundled in the program.
    pub const fn clip(self) -> &'static [u8] {
        match self {
            Spoken::Dark => include_bytes!("../../../assets/voice/dark-mode.wav"),
            Spoken::Light => include_bytes!("../../../assets/voice/light-mode.wav"),
        }
    }

    /// The recording's sample rate and samples, at the level it was recorded: never made louder
    /// or softer (Signature Kit, 10.4).
    pub fn samples(self) -> Option<(u32, Vec<f32>)> {
        decode_wav(self.clip())
    }
}

/// Reads a mono, 16-bit PCM WAV file. Anything else is refused: a wrong guess would play noise.
pub fn decode_wav(file: &[u8]) -> Option<(u32, Vec<f32>)> {
    let le16 = |at: usize| Some(u16::from_le_bytes(file.get(at..at + 2)?.try_into().ok()?));
    let le32 = |at: usize| Some(u32::from_le_bytes(file.get(at..at + 4)?.try_into().ok()?));
    if file.get(0..4)? != b"RIFF" || file.get(8..12)? != b"WAVE" {
        return None;
    }
    let (mut at, mut rate, mut data) = (12usize, None, None);
    while let (Some(id), Some(size)) = (file.get(at..at + 4), le32(at + 4)) {
        let (body, size) = (at + 8, size as usize);
        match id {
            b"fmt " => {
                // PCM, one channel, 16 bits.
                if le16(body)? != 1 || le16(body + 2)? != 1 || le16(body + 14)? != 16 {
                    return None;
                }
                rate = le32(body + 4);
            }
            b"data" => data = Some(file.get(body..body.checked_add(size)?.min(file.len()))?),
            _ => {}
        }
        // Chunks are padded to an even length.
        at = body.checked_add(size)?.checked_add(size & 1)?;
    }
    let (rate, data) = (rate.filter(|r| (8_000..=96_000).contains(r))?, data?);
    let samples: Vec<f32> = data.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.).collect();
    (!samples.is_empty()).then_some((rate, samples))
}

/// The computer's default speaker. One stream, opened at the first sound and kept; everything
/// that plays is mixed into it. If no speaker can be opened the app stays silent and says nothing:
/// sound is never the only signal.
pub struct Speaker {
    queue: std::sync::mpsc::Sender<Ask>,
}

/// Whether a speaker can be used, from what its driver reports. A faulty or virtual device can
/// report no channels (which would panic in the audio callback) or an absurd rate (which would
/// ask for gigabytes when a sound is brought to it).
fn usable_speaker(writes_f32: bool, channels: usize, rate: u32) -> bool {
    writes_f32 && channels > 0 && (8_000..=384_000).contains(&rate)
}

/// The most sounds that may wait to be played. The app makes at most 25 a second, each a fraction
/// of a second long, so more than this means the speaker has stopped taking them.
const MOST_AT_ONCE: usize = 16;

/// What is playing: each sound's samples at the speaker's rate, and how far into it we are.
type Playing = Vec<(Vec<f32>, usize)>;

/// Adds a sound to what is playing. A new spoken line cuts off one still playing; short sounds
/// overlap; and when too many are waiting the oldest are dropped.
fn queue_for_playing(playing: &mut Playing, ready: Vec<f32>, speaker_rate: u32) {
    if ready.len() > speaker_rate as usize {
        playing.retain(|(samples, _)| samples.len() <= speaker_rate as usize);
    }
    playing.push((ready, 0));
    if playing.len() > MOST_AT_ONCE {
        let extra = playing.len() - MOST_AT_ONCE;
        playing.drain(..extra);
    }
}

/// Stops everything that is playing, at once.
fn hush(playing: &mut Playing) {
    playing.clear();
}

/// What the sound thread is asked to do.
enum Ask {
    Play(u32, std::sync::Arc<[f32]>),
    /// Stop what is playing now: the microphone has opened.
    Hush,
}

impl Speaker {
    /// Starts the thread that owns the stream. The stream itself opens when the first sound arrives.
    pub fn start() -> Self {
        let (queue, asks) = std::sync::mpsc::channel::<Ask>();
        let _ = std::thread::Builder::new().name("parachute-sound".into()).spawn(move || {
            use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
            let playing = std::sync::Arc::new(std::sync::Mutex::new(Playing::new()));
            // Set by the stream's error callback: the device went away (unplugged, Bluetooth off).
            let broken = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            let mut stream = None;
            let mut speaker_rate = 0u32;
            // After a failed open, wait before trying again: a missing or unsupported speaker is
            // not asked 25 times a second.
            let mut not_before: Option<std::time::Instant> = None;
            for ask in asks {
                let (rate, samples) = match ask {
                    Ask::Play(rate, samples) => (rate, samples),
                    Ask::Hush => {
                        if let Ok(mut playing) = playing.lock() {
                            hush(&mut playing);
                        }
                        continue;
                    }
                };
                if broken.swap(false, std::sync::atomic::Ordering::Relaxed) {
                    stream = None;
                    if let Ok(mut playing) = playing.lock() {
                        hush(&mut playing);
                    }
                }
                if stream.is_none() {
                    if not_before.is_some_and(|at| std::time::Instant::now() < at) {
                        continue;
                    }
                    let opened = (|| {
                        let device = cpal::default_host().default_output_device()?;
                        let config = device.default_output_config().ok()?;
                        let channels = config.channels() as usize;
                        let out_rate = config.sample_rate().0;
                        if !usable_speaker(config.sample_format() == cpal::SampleFormat::F32, channels, out_rate) {
                            return None;
                        }
                        let mixing = playing.clone();
                        let failed = broken.clone();
                        let stream = device
                            .build_output_stream(
                                &config.into(),
                                move |out: &mut [f32], _| {
                                    out.fill(0.);
                                    let Ok(mut playing) = mixing.try_lock() else { return };
                                    for (samples, at) in playing.iter_mut() {
                                        for frame in out.chunks_mut(channels) {
                                            let Some(&sample) = samples.get(*at) else { break };
                                            for channel in frame {
                                                *channel = (*channel + sample).clamp(-1., 1.);
                                            }
                                            *at += 1;
                                        }
                                    }
                                    playing.retain(|(samples, at)| *at < samples.len());
                                },
                                move |_| failed.store(true, std::sync::atomic::Ordering::Relaxed),
                                None,
                            )
                            .ok()?;
                        stream.play().ok()?;
                        Some((stream, out_rate))
                    })();
                    match opened {
                        Some((opened, rate)) => {
                            (stream, speaker_rate) = (Some(opened), rate);
                            not_before = None;
                        }
                        // No speaker: stay silent, and try again in a few seconds.
                        None => {
                            not_before = Some(std::time::Instant::now() + std::time::Duration::from_secs(5));
                            continue;
                        }
                    }
                }
                let ready = resample(&samples, rate, speaker_rate);
                if let Ok(mut playing) = playing.lock() {
                    queue_for_playing(&mut playing, ready, speaker_rate);
                }
            }
        });
        Self { queue }
    }

    /// Stops what is playing. Called when the microphone opens, so the tail of a sound or a
    /// spoken line is not recorded as part of a request.
    pub fn hush(&self) {
        let _ = self.queue.send(Ask::Hush);
    }

    /// Plays a recorded line at its own rate and level.
    pub fn say(&self, line: Spoken) {
        if let Some((rate, samples)) = line.samples() {
            let _ = self.queue.send(Ask::Play(rate, samples.into()));
        }
    }
}

impl Output for Speaker {
    fn play(&self, samples: std::sync::Arc<[f32]>) {
        let _ = self.queue.send(Ask::Play(RATE, samples));
    }
    fn hush(&self) {
        Speaker::hush(self);
    }
}

/// Brings `samples` from one rate to another by straight-line interpolation. Enough for sounds
/// that hold nothing above 2.4 kHz and for speech at 24 kHz.
pub fn resample(samples: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to || samples.is_empty() || from == 0 || to == 0 {
        return samples.to_vec();
    }
    let len = (samples.len() as u64 * to as u64 / from as u64) as usize;
    (0..len)
        .map(|i| {
            let at = i as f64 * from as f64 / to as f64;
            let (a, frac) = (at as usize, (at.fract()) as f32);
            let first = samples[a.min(samples.len() - 1)];
            let second = samples[(a + 1).min(samples.len() - 1)];
            first + (second - first) * frac
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Sound; 7] = [Sound::Press, Sound::Toggle, Sound::Open, Sound::Close, Sound::Dialog, Sound::Success, Sound::Error];

    fn peak_dbfs(samples: &[f32]) -> f32 {
        peak_of(samples)
    }

    /// How long until the sound has faded to silence (under -60 dB of its own peak).
    fn length_ms(samples: &[f32]) -> f32 {
        let peak = samples.iter().fold(0f32, |m, s| m.max(s.abs()));
        let last = samples.iter().rposition(|s| s.abs() > peak / 1000.).unwrap_or(0);
        last as f32 * 1000. / RATE as f32
    }

    #[test]
    fn every_pitch_is_on_the_one_scale_and_every_wave_is_soft() {
        // D major pentatonic: D4 E4 F#4 A4 D5 E5 F#5 A5 B5 D6.
        const SCALE: [f32; 10] = [293.66, 329.63, 369.99, 440.0, 587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];
        for sound in ALL {
            for note in recipe(sound) {
                for pitch in [note.from, note.to] {
                    assert!(SCALE.iter().any(|s| (s - pitch).abs() < 0.01), "{sound:?} uses {pitch} Hz, off the scale");
                }
                assert!((4.0..=12.0).contains(&note.attack_ms), "{sound:?} attack {} ms", note.attack_ms);
                assert!(note.peak <= 0.06, "{sound:?} peak gain {}", note.peak);
            }
        }
    }

    #[test]
    fn each_sound_is_as_short_and_as_quiet_as_the_kit_says() {
        // (sound, length in ms, peak in dBFS) from the Signature Kit, section 10.2.
        for (sound, kit_ms, kit_db) in [
            (Sound::Press, 68., -28.9),
            (Sound::Toggle, 61., -29.6),
            (Sound::Open, 134., -23.2),
            (Sound::Close, 120., -25.2),
            (Sound::Dialog, 267., -23.0),
            (Sound::Success, 304., -20.7),
            (Sound::Error, 260., -18.9),
        ] {
            let samples = render(sound);
            let (ms, db) = (length_ms(&samples), peak_dbfs(&samples));
            // Same recipe and the kit's own level; the filter differs a little from the browser's.
            assert!((ms - kit_ms).abs() <= 45., "{sound:?} lasts {ms:.0} ms, the kit says {kit_ms}");
            assert!((db - kit_db).abs() <= 0.2, "{sound:?} peaks at {db:.1} dBFS, the kit says {kit_db}");
            // Hard limits whatever the recipe: under a third of a second and under -18 dBFS.
            assert!(ms <= 340. && db <= -18., "{sound:?}: {ms:.0} ms, {db:.1} dBFS");
            assert!(samples.iter().all(|s| s.is_finite()));
            // It starts and ends in silence, so nothing clicks.
            assert!(samples[0].abs() < 0.001 && samples[samples.len() - 1].abs() < 0.0005);
        }
        // The loudest interface sound is the error, and it stays 12 dB under the voice (about -6).
        let loudest = ALL.iter().map(|&s| peak_dbfs(&render(s))).fold(f32::MIN, f32::max);
        assert!((loudest - peak_dbfs(&render(Sound::Error))).abs() < 0.01 && loudest <= -18.);
    }

    #[test]
    fn nothing_harsh_is_left_above_the_low_pass() {
        // Energy above 6 kHz is a tiny part of the whole: no harsh highs from the triangle waves.
        for sound in [Sound::Press, Sound::Error] {
            let samples = render(sound);
            let total: f32 = samples.iter().map(|s| s * s).sum();
            // A crude high-pass: the difference between neighbours is large only for high frequencies.
            let high: f32 = samples.windows(2).map(|w| (w[1] - w[0]).powi(2)).sum();
            assert!(high / total < 0.02, "{sound:?}: {:.4} of its energy is harsh", high / total);
        }
    }

    /// Stands in for the speaker: remembers what it was asked to play.
    #[derive(Default)]
    struct Recorder(std::sync::Mutex<Vec<usize>>);
    impl Output for Recorder {
        fn play(&self, samples: std::sync::Arc<[f32]>) {
            self.0.lock().unwrap().push(samples.len());
        }
    }

    fn manners() -> (Manners, std::sync::Arc<Recorder>) {
        let speaker = std::sync::Arc::new(Recorder::default());
        (Manners::new(speaker.clone()), speaker)
    }
    fn played(speaker: &Recorder) -> usize {
        speaker.0.lock().unwrap().len()
    }

    #[test]
    fn nothing_plays_before_the_first_action_or_with_sound_off() {
        let (mut m, speaker) = manners();
        // The app opened; nothing has been pressed. A result arriving by itself is silent.
        assert!(!m.play(Sound::Success, 0, true));
        assert_eq!(played(&speaker), 0);
        // The first press unlocks sound, and makes its own.
        m.first_action();
        assert!(m.play(Sound::Press, 10, true));
        assert_eq!(played(&speaker), 1);
        // Sound switched off: nothing, whatever happens.
        assert!(!m.play(Sound::Error, 1_000, false));
        assert_eq!(played(&speaker), 1);
    }

    #[test]
    fn rapid_actions_do_not_machine_gun() {
        let (mut m, speaker) = manners();
        m.first_action();
        assert!(m.play(Sound::Press, 1_000, true));
        // Any two sounds: at least 40 ms apart.
        assert!(!m.play(Sound::Toggle, 1_020, true));
        assert!(m.play(Sound::Toggle, 1_040, true));
        // The same sound: at least 90 ms before it repeats.
        assert!(!m.play(Sound::Toggle, 1_100, true));
        assert!(m.play(Sound::Toggle, 1_130, true));
        assert_eq!(played(&speaker), 3);
    }

    #[test]
    fn a_sound_is_rendered_once_and_reused() {
        let (mut m, speaker) = manners();
        m.first_action();
        for at in [0, 500, 1_000] {
            assert!(m.play(Sound::Press, at, true));
        }
        let lengths = speaker.0.lock().unwrap().clone();
        assert_eq!(lengths, vec![render(Sound::Press).len(); 3]);
        assert_eq!(m.rendered(), 1, "the same sound was rendered again");
    }

    /// A speaker is used only when what its driver reports can be played safely: a sound format
    /// this code writes, at least one channel, and a rate in the range of real hardware. A faulty
    /// or virtual device that reports nonsense is refused, and the app stays silent instead of
    /// crashing in the audio callback or asking for gigabytes of memory.
    #[test]
    fn a_speaker_that_reports_nonsense_is_refused() {
        assert!(usable_speaker(true, 2, 48_000));
        assert!(usable_speaker(true, 1, 44_100));
        assert!(usable_speaker(true, 8, 192_000));
        assert!(!usable_speaker(false, 2, 48_000), "a format this code does not write");
        assert!(!usable_speaker(true, 0, 48_000), "no channels: the callback would divide a buffer by zero");
        for rate in [0, 7_999, 384_001, u32::MAX] {
            assert!(!usable_speaker(true, 2, rate), "a rate of {rate} Hz was accepted");
        }
        // The largest clip, at the highest rate accepted, stays a small allocation.
        let (rate, line) = Spoken::Dark.samples().unwrap();
        let longest = resample(&line, rate, 384_000).len() * std::mem::size_of::<f32>();
        assert!(longest < 4 * 1024 * 1024, "{longest} bytes for one line");
    }

    /// What is waiting to be played never grows without limit. If the speaker stops taking sound
    /// (unplugged, Bluetooth off), old sounds are dropped instead of piling up.
    #[test]
    fn sounds_do_not_pile_up_when_the_speaker_stops_taking_them() {
        let mut playing = Vec::new();
        for _ in 0..500 {
            queue_for_playing(&mut playing, vec![0.1; 3_000], 48_000);
        }
        assert!(playing.len() <= MOST_AT_ONCE, "{} sounds are waiting", playing.len());
        // A new spoken line still cuts off one that is playing, and is never the one dropped.
        queue_for_playing(&mut playing, vec![0.1; 60_000], 48_000);
        queue_for_playing(&mut playing, vec![0.2; 70_000], 48_000);
        let long: Vec<usize> = playing.iter().map(|(s, _)| s.len()).filter(|n| *n > 48_000).collect();
        assert_eq!(long, [70_000], "two spoken lines at once, or the new one was dropped");
        // Hush empties everything at once: used when the microphone opens.
        hush(&mut playing);
        assert!(playing.is_empty());
    }

    /// Both bundled recordings and both bundled logos decode. A bad replacement fails here, not
    /// the first time a person opens a page.
    #[test]
    fn the_bundled_pictures_decode() {
        for (name, png) in [
            ("ai-solution-logo-dark.png", &include_bytes!("../../../assets/brand/ai-solution-logo-dark.png")[..]),
            ("ai-solution-logo-light.png", &include_bytes!("../../../assets/brand/ai-solution-logo-light.png")[..]),
        ] {
            let image = tiny_skia::Pixmap::decode_png(png).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!((image.width(), image.height()), (822, 288), "{name}");
        }
    }

    #[test]
    fn a_spoken_line_exists_for_each_recorded_clip_and_says_its_exact_words() {
        for (line, words, file, seconds) in [
            (Spoken::Dark, "Dark Mode Activated", "dark-mode.wav", 1.45),
            (Spoken::Light, "Light Mode Activated", "light-mode.wav", 1.43),
        ] {
            assert_eq!(line.words(), words);
            let (rate, samples) = line.samples().expect("the bundled recording decodes");
            assert_eq!(rate, 24_000, "{file}");
            assert!((samples.len() as f32 / rate as f32 - seconds).abs() < 0.02, "{file} lasts {} s", samples.len() as f32 / rate as f32);
            // The level Stefano approved: peak about -6 dBFS. Played as recorded, never changed.
            let peak = peak_of(&samples);
            assert!((peak - -6.0).abs() < 0.3, "{file} peaks at {peak:.1} dBFS");
        }
        // Every interface sound sits at least 12 dB under the voice.
        let loudest = ALL.iter().map(|&s| peak_of(&render(s))).fold(f32::MIN, f32::max);
        assert!(loudest <= -6.0 - 12.0, "an interface sound is within 12 dB of the voice: {loudest:.1}");
    }

    #[test]
    fn a_broken_recording_is_refused_and_never_played_as_noise() {
        assert!(decode_wav(b"").is_none());
        assert!(decode_wav(b"RIFF\0\0\0\0WAVE").is_none());
        assert!(decode_wav(&[0u8; 64]).is_none());
        // A header that claims more sound than the file holds.
        let mut short = Spoken::Dark.clip()[..200].to_vec();
        short.truncate(120);
        assert!(decode_wav(&short).map_or(true, |(_, s)| s.len() <= 60));
        // Stereo or 8-bit is not what Parachute bundles: refused, not guessed at.
        let mut stereo = Spoken::Dark.clip().to_vec();
        stereo[22] = 2;
        assert!(decode_wav(&stereo).is_none());
    }

    fn peak_of(samples: &[f32]) -> f32 {
        20. * samples.iter().fold(0f32, |m, s| m.max(s.abs())).log10()
    }

    #[test]
    fn a_sound_keeps_its_length_and_level_at_another_speaker_rate() {
        let press = render(Sound::Press);
        for to in [44_100, 48_000, 96_000, 22_050] {
            let out = resample(&press, RATE, to);
            let (before, after) = (press.len() as f32 / RATE as f32, out.len() as f32 / to as f32);
            assert!((before - after).abs() < 0.001, "{to} Hz: {before} s became {after} s");
            assert!((peak_of(&out) - peak_of(&press)).abs() < 0.5, "{to} Hz changed the level");
            assert!(out.iter().all(|s| s.is_finite() && s.abs() <= 1.));
        }
        assert_eq!(resample(&press, RATE, RATE), press);
        assert!(resample(&[], RATE, 44_100).is_empty());
        // A recorded line, from its 24 kHz to a 48 kHz speaker: twice the samples, the same level.
        let (rate, line) = Spoken::Dark.samples().unwrap();
        let out = resample(&line, rate, 48_000);
        assert_eq!(out.len(), line.len() * 2);
        assert!((peak_of(&out) - peak_of(&line)).abs() < 0.3);
    }

    /// What the app can see of itself between two moments, and the one sound that follows.
    fn seen() -> Seen {
        Seen { page: 1, tab: 0, switches: 0b0101, menu_open: false, question: false, result: None, task: None, presses: 0, sent: 0 }
    }

    /// A press that starts work (sending a request, testing a connection) makes the press sound.
    /// It is the quietest one, and anything else that changed in the same moment outranks it.
    #[test]
    fn a_press_that_starts_work_makes_the_press_sound() {
        let before = seen();
        assert_eq!(sound_for(&before, &Seen { presses: 1, ..before }), Some(Sound::Press));
        assert_eq!(sound_for(&Seen { presses: 1, ..before }, &Seen { presses: 1, ..before }), None);
        assert_eq!(sound_for(&Seen { presses: 1, ..before }, &Seen { presses: 2, ..before }), Some(Sound::Press));
        // Sending a request also opens Timeline: one sound, and it is the press.
        assert_eq!(sound_for(&before, &Seen { sent: 1, page: 0, ..before }), Some(Sound::Press));
        // A navigation item or a switch is a press on a control too: its own sound, not both.
        assert_eq!(sound_for(&before, &Seen { presses: 1, page: 0, ..before }), Some(Sound::Toggle));
        assert_eq!(sound_for(&before, &Seen { presses: 1, switches: 0, ..before }), Some(Sound::Toggle));
        assert_eq!(sound_for(&before, &Seen { presses: 1, menu_open: true, ..before }), Some(Sound::Open));
        // A result arriving in the same redraw is what the person is waiting for.
        assert_eq!(sound_for(&before, &Seen { presses: 1, result: Some((true, 3)), ..before }), Some(Sound::Success));
    }

    /// A task finishing is the result a person waits for longest: it worked, or it did not. A task
    /// the person stopped is their own doing and stays quiet, and so does a task that is listed
    /// already when the app opens or that is still running.
    #[test]
    fn a_task_that_ends_sounds_once_and_a_stopped_one_does_not() {
        let before = seen();
        let ended = |mark, how| Seen { task: Some((mark, how)), ..before };
        assert_eq!(sound_for(&before, &ended(1, Ended::Worked)), Some(Sound::Success));
        assert_eq!(sound_for(&before, &ended(1, Ended::Failed)), Some(Sound::Error));
        assert_eq!(sound_for(&before, &ended(1, Ended::Stopped)), None);
        assert_eq!(sound_for(&before, &ended(1, Ended::Running)), None);
        // Running, then finished: one sound, at the finish.
        assert_eq!(sound_for(&ended(1, Ended::Running), &ended(1, Ended::Worked)), Some(Sound::Success));
        // The same finished task on the next redraw: nothing more.
        assert_eq!(sound_for(&ended(1, Ended::Worked), &ended(1, Ended::Worked)), None);
        // A second task that also worked is a new result.
        assert_eq!(sound_for(&ended(1, Ended::Worked), &ended(2, Ended::Worked)), Some(Sound::Success));
        // Finishing while the person turns a page: the result wins, one sound.
        assert_eq!(sound_for(&before, &Seen { page: 2, ..ended(1, Ended::Failed) }), Some(Sound::Error));
    }

    #[test]
    fn one_change_makes_one_sound_and_no_change_makes_none() {
        let before = seen();
        assert_eq!(sound_for(&before, &before), None, "nothing changed");
        // A switch flips: toggle.
        assert_eq!(sound_for(&before, &Seen { switches: 0b0111, ..before }), Some(Sound::Toggle));
        // A tab or page changes: toggle (a segment changed), never a press on top of it.
        assert_eq!(sound_for(&before, &Seen { tab: 2, ..before }), Some(Sound::Toggle));
        assert_eq!(sound_for(&before, &Seen { page: 2, ..before }), Some(Sound::Toggle));
        // A menu opens and closes.
        assert_eq!(sound_for(&before, &Seen { menu_open: true, ..before }), Some(Sound::Open));
        assert_eq!(sound_for(&Seen { menu_open: true, ..before }, &before), Some(Sound::Close));
        // A question appears: dialog. It going away is silent.
        assert_eq!(sound_for(&before, &Seen { question: true, ..before }), Some(Sound::Dialog));
        assert_eq!(sound_for(&Seen { question: true, ..before }, &before), None);
        // A result arrives: success or error. The same result staying on screen is silent.
        assert_eq!(sound_for(&before, &Seen { result: Some((true, 7)), ..before }), Some(Sound::Success));
        assert_eq!(sound_for(&before, &Seen { result: Some((false, 7)), ..before }), Some(Sound::Error));
        let shown = Seen { result: Some((false, 7)), ..before };
        assert_eq!(sound_for(&shown, &shown), None);
        // A new result replaces an old one: it sounds again.
        assert_eq!(sound_for(&shown, &Seen { result: Some((false, 8)), ..before }), Some(Sound::Error));
        // A result clearing is silent.
        assert_eq!(sound_for(&shown, &before), None);
    }

    #[test]
    fn a_result_outranks_everything_and_a_question_outranks_a_switch() {
        let before = seen();
        // Several things at once (a press that both flips a switch and fails): one sound, the result.
        let after = Seen { switches: 0, tab: 3, result: Some((false, 1)), ..before };
        assert_eq!(sound_for(&before, &after), Some(Sound::Error));
        let after = Seen { switches: 0, question: true, ..before };
        assert_eq!(sound_for(&before, &after), Some(Sound::Dialog));
    }
}

