//! Dive 5 Phase D5.3 — Continuous Background Observation Ring.
//!
//! Keeps the freshest event-driven UIA/AT-SPI snapshot cached in memory while an agent task is
//! active so post-action turns and live observers can inspect screen changes in `0 ms` with
//! **zero idle CPU/GPU spin** (pure `watch::Receiver::changed()` wakeups) and without ever
//! clobbering live `eN` element bindings in `UiaEngine`.

use parachute_uia::{UiSnapshot, UiaChangeSignal, UiaEngine};
use parking_lot::RwLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Clone, Default)]
pub struct ObservationRing {
    /// Latest bound snapshot (its `eN` element IDs are valid in `UiaEngine`).
    latest: Arc<RwLock<Option<(Instant, UiSnapshot)>>>,
    /// Latest read-only event-driven snapshot (never overwrites `UiaEngine`'s `eN` map).
    latest_observed: Arc<RwLock<Option<(Instant, UiSnapshot)>>>,
    active: Arc<AtomicBool>,
}

impl ObservationRing {
    pub fn new() -> Self {
        Self::default()
    }

    /// Records a newly captured bound snapshot from an execution or foreground scan.
    pub fn record(&self, snap: UiSnapshot) {
        let now = Instant::now();
        *self.latest_observed.write() = Some((now, snap.clone()));
        *self.latest.write() = Some((now, snap));
    }

    /// Records a read-only background observation without replacing bound `eN` snapshots.
    pub fn record_observed(&self, snap: UiSnapshot) {
        *self.latest_observed.write() = Some((Instant::now(), snap));
    }

    /// Returns a cached bound snapshot if it is strictly newer than `max_age` (`0 ms` fast path!).
    pub fn fresh(&self, max_age: Duration) -> Option<UiSnapshot> {
        let guard = self.latest.read();
        let (ts, snap) = guard.as_ref()?;
        if ts.elapsed() <= max_age {
            Some(snap.clone())
        } else {
            None
        }
    }

    /// Returns the newest read-only observed snapshot within `max_age`.
    pub fn fresh_observed(&self, max_age: Duration) -> Option<UiSnapshot> {
        let guard = self.latest_observed.read();
        let (ts, snap) = guard.as_ref()?;
        if ts.elapsed() <= max_age {
            Some(snap.clone())
        } else {
            None
        }
    }

    /// Marks whether an active desktop task is running (pauses background captures when idle = 0% CPU).
    pub fn set_active(&self, on: bool) {
        self.active.store(on, Ordering::SeqCst);
    }

    /// Spawns a pure event-driven background listener (`watch::Receiver::changed`) that refreshes
    /// `latest_observed` on UIA change events ONLY while `active` is true (zero idle CPU!).
    pub fn spawn_event_refresher(&self, uia: UiaEngine, signal: UiaChangeSignal) {
        let ring = self.clone();
        tokio::spawn(async move {
            let mut rx = signal.subscribe();
            while rx.changed().await.is_ok() {
                if !ring.active.load(Ordering::Acquire) {
                    continue;
                }
                // Brief coalesce so rapid focus bursts collapse into one lightweight capture.
                tokio::time::sleep(Duration::from_millis(45)).await;
                if !ring.active.load(Ordering::Acquire) {
                    continue;
                }
                if let Ok(snap) = uia.observe_foreground(60).await {
                    ring.record_observed(snap);
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_fresh_snapshot_within_budget_and_expires_stale_one() {
        let ring = ObservationRing::new();
        assert!(ring.fresh(Duration::from_millis(200)).is_none());
        let mut snap = UiSnapshot::default();
        snap.window.title = "YouTube".into();
        ring.record(snap);
        let got = ring.fresh(Duration::from_secs(5)).expect("fresh snapshot");
        assert_eq!(got.window.title, "YouTube");
        assert_eq!(
            ring.fresh_observed(Duration::from_secs(5)).unwrap().window.title,
            "YouTube"
        );
        assert!(ring.fresh(Duration::ZERO).is_none());
    }

    #[test]
    fn observed_update_never_clobbers_bound_snapshot() {
        let ring = ObservationRing::new();
        let mut bound = UiSnapshot::default();
        bound.window.title = "Bound Tab".into();
        ring.record(bound);

        let mut obs = UiSnapshot::default();
        obs.window.title = "Observed Popup".into();
        ring.record_observed(obs);

        assert_eq!(ring.fresh(Duration::from_secs(5)).unwrap().window.title, "Bound Tab");
        assert_eq!(
            ring.fresh_observed(Duration::from_secs(5)).unwrap().window.title,
            "Observed Popup"
        );
    }
}
