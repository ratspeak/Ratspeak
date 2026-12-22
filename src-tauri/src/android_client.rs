//! Android: where this window's host runs. With Ratspeak
//! Core installed and set up (its own agreement accepted), Ratspeak is its
//! client through Core's binder, and Core's service takes Ratspeak's profile by
//! itself on its first start (or stages it for its import sheet beside
//! identities of its own). Installed but not set up, Core never runs for
//! Ratspeak: the gate says to open it, and Ratspeak's own host keeps serving
//! underneath if it was in use. Without Core, the get screen offers it first;
//! its skip runs Ratspeak's own host on Ratspeak's own folder
//! (`android_standalone`) while the window is open, Android's version of iOS
//! standalone. Once Core has taken the profile, Ratspeak is only its client.
//! Every fact is read again from disk and the package manager, so a kill
//! anywhere resumes.
//!
//! The link reaches either host through one hand-off connector that follows
//! the mode, so a mode can change without a new link. Facts are read and
//! followed on one thread of their own ([`Follower`]): the window's visibility
//! (the UI thread), a call, the watch and the page only ask.

use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// What Ratspeak holds of the profile, as `RatspeakProfileHandoverService` says.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Profile {
    #[default]
    None,
    Holding,
    HandedOver,
}

impl Profile {
    /// `IRatspeakProfileHandover`'s states; anything else reads as holding,
    /// which never starts over on an empty profile.
    pub(crate) fn from_state(state: i32) -> Self {
        match state {
            0 => Self::None,
            2 => Self::HandedOver,
            _ => Self::Holding,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Holding => "holding",
            Self::HandedOver => "handed_over",
        }
    }
}

/// What decides the mode, read at each launch, return and watch.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Facts {
    /// Ratspeak Core is installed with a trusted signer.
    pub installed: bool,
    /// Ratspeak Core's own agreement is accepted, so its host may run.
    pub set_up: bool,
    /// The installed Ratspeak Core cannot take a held profile, which waits for
    /// its update: before 1.0.1 it would lose the move's empty folders, and
    /// before encryption it could not open it.
    pub core_outdated: bool,
    pub profile: Profile,
    /// "Use without it" (or "Keep using Ratspeak") was chosen.
    pub chosen: bool,
    /// Why Ratspeak Core's service does not serve, when it is a stop or a
    /// failure Continue anyway follows (never `profile_busy`).
    pub core_off: Option<crate::core_off::Off>,
    /// Continue anyway was chosen, until a full host next serves.
    pub offline_chosen: bool,
    /// An offline host could serve: Core's own word, or for a profile still
    /// here, an identity with no PIN or key at exactly this build's schema.
    pub offline_possible: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Decision {
    /// Ratspeak Core's client; it takes a profile still held here itself.
    Client,
    /// Ratspeak Core is installed but not set up: open it to finish. Its host
    /// never runs for Ratspeak until then; `standalone` keeps Ratspeak's own
    /// host serving underneath.
    Setup { standalone: bool },
    /// Ratspeak Core took the profile and is gone: get it again.
    Missing,
    /// Ratspeak's own host, bare minimum, while the window is open.
    Standalone,
    /// The get screen; `existing` when a profile waits here (a-update), else a-new.
    Get { existing: bool },
    /// Ratspeak Core is off and Continue anyway was chosen: its offline host
    /// in its own process, or, with the profile still here (`own`),
    /// Ratspeak's own host as the offline host.
    Offline { own: bool },
}

/// The gate offers Continue anyway.
pub(crate) fn offers_offline(facts: &Facts) -> bool {
    facts.installed && facts.set_up && facts.core_off.is_some() && facts.offline_possible
}

pub(crate) fn decide(facts: &Facts) -> Decision {
    let waits_for_update = facts.core_outdated && facts.profile == Profile::Holding;
    if facts.installed && facts.set_up && !waits_for_update {
        if facts.offline_chosen && offers_offline(facts) {
            return Decision::Offline {
                own: facts.profile == Profile::Holding,
            };
        }
        return Decision::Client;
    }
    if facts.installed {
        return Decision::Setup {
            standalone: facts.chosen && facts.profile != Profile::HandedOver,
        };
    }
    // The profile is Ratspeak Core's now, kept in its data; a second one here would split it.
    if facts.profile == Profile::HandedOver {
        return Decision::Missing;
    }
    if facts.chosen {
        return Decision::Standalone;
    }
    Decision::Get {
        existing: facts.profile == Profile::Holding,
    }
}

/// Where the hand-off connector goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Target {
    None,
    Embedded,
    Core,
    /// Ratspeak Core's offline host, bound while the window is seen.
    CoreOffline,
}

/// The own host runs only while the window is seen, or a call keeps it.
pub(crate) fn target(decision: Decision, visible: bool, call: bool) -> Target {
    match decision {
        Decision::Client | Decision::Missing => Target::Core,
        // Nothing keeps an offline host past the window: no calls offline.
        Decision::Offline { own: false } if visible => Target::CoreOffline,
        Decision::Offline { own: true } if visible => Target::Embedded,
        Decision::Offline { .. } => Target::None,
        Decision::Standalone | Decision::Setup { standalone: true } if visible || call => {
            Target::Embedded
        }
        Decision::Standalone | Decision::Setup { .. } | Decision::Get { .. } => Target::None,
    }
}

/// `android_client_state` for the page (`android_client.js`); `failure` is
/// the own host's one-time update that did not finish, `bytes` the size of the
/// profile Ratspeak Core is taking.
pub(crate) fn state_json(
    decision: Decision,
    facts: &Facts,
    failure: Option<(&str, Option<u64>)>,
    bytes: Option<u64>,
) -> serde_json::Value {
    use serde_json::json;
    let holding = facts.profile == Profile::Holding;
    let (mode, existing) = match decision {
        Decision::Client | Decision::Offline { .. } => ("client", false),
        Decision::Setup { .. } => ("setup", holding),
        Decision::Missing => ("missing", false),
        Decision::Standalone => ("standalone", holding),
        Decision::Get { existing } => ("get", existing),
    };
    json!({
        "installed": facts.installed,
        "set_up": facts.set_up,
        "mode": mode,
        "existing": existing,
        "profile": facts.profile.name(),
        // Ratspeak Core needs its update before it takes what is held here.
        "outdated": facts.installed && facts.core_outdated && holding,
        "failure": failure.map(|(reason, short_by)| json!({ "reason": reason, "short_by": short_by })),
        "bytes": bytes,
    })
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

/// One follower of the facts. Every entry asks ([`Follower::ask`]) and
/// returns at once; the follower's own thread runs one follow for every ask
/// made before it began ([`Follower::next`], [`Follower::finished`]), so a
/// slow follow (JNI, the package manager, Ratspeak Core's answer, a lock)
/// never holds the UI thread, and asks made meanwhile fold into one follow.
#[derive(Default)]
pub(crate) struct Follower {
    asked: Mutex<Asked>,
    wake: Condvar,
    done: Mutex<u64>,
    settled: Condvar,
}

#[derive(Default)]
struct Asked {
    generation: u64,
    retry: bool,
}

impl Follower {
    /// Ask for a follow; `retry` starts the own host again after a failure.
    /// Never waits; the ticket names the follow that answers it.
    pub(crate) fn ask(&self, retry: bool) -> u64 {
        let mut asked = lock(&self.asked);
        asked.generation += 1;
        asked.retry |= retry;
        self.wake.notify_one();
        asked.generation
    }

    /// The follower thread: waits for an ask past `handled`, then takes it.
    pub(crate) fn next(&self, handled: u64) -> (u64, bool) {
        let mut asked = lock(&self.asked);
        while asked.generation <= handled {
            asked = self
                .wake
                .wait(asked)
                .unwrap_or_else(|error| error.into_inner());
        }
        (asked.generation, std::mem::take(&mut asked.retry))
    }

    /// The follow that took `generation` is done.
    pub(crate) fn finished(&self, generation: u64) {
        *lock(&self.done) = generation;
        self.settled.notify_all();
    }

    /// Off the UI thread only: waits up to `limit` for the follow that
    /// answers `ticket`; false when it has not come.
    pub(crate) fn wait(&self, ticket: u64, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        let mut done = lock(&self.done);
        while *done < ticket {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            done = self
                .settled
                .wait_timeout(done, left)
                .unwrap_or_else(|error| error.into_inner())
                .0;
        }
        true
    }

    /// Runs `follow` for every ask, forever; the follower thread's body. A
    /// follow that panics is logged, and the next ask follows again.
    pub(crate) fn run(&self, follow: impl Fn(bool)) {
        let mut handled = 0;
        loop {
            let (generation, retry) = self.next(handled);
            if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| follow(retry))).is_err() {
                tracing::error!(reason = "follow_panicked", "a follow of the facts failed");
            }
            handled = generation;
            self.finished(generation);
        }
    }
}

#[cfg(target_os = "android")]
pub(crate) use glue::*;

#[cfg(target_os = "android")]
mod glue {
    use std::io;
    use std::os::fd::OwnedFd;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU8, Ordering};
    use std::sync::mpsc;
    use std::sync::{Arc, OnceLock};
    use std::time::Duration;

    use ratspeak_ipc_client::{api::Secret, Endpoint, HandoffConnector, LinkHold};
    use ratspeak_shell::{android_host, preferences, ClientKind, Shell, ShellError};
    use tauri::{AppHandle, Emitter};

    use super::*;
    use crate::android_native::with_android_class;
    use crate::android_standalone as standalone;

    /// Kept in the app's own `preferences.json`.
    const STANDALONE_CHOSEN: &str = "standalone_chosen";
    pub(crate) const STATE_EVENT: &str = "android_client_state";
    const STANDALONE_CLASS: &str = "org/ratspeak/android/RatspeakStandalone";
    /// How often Ratspeak Core's install and setup, the profile and the gate are read.
    const WATCH: Duration = Duration::from_secs(2);
    /// How long a page's question waits for the follow that answers it.
    const ANSWER_WAIT: Duration = Duration::from_secs(5);

    const TARGET_NONE: u8 = 0;
    const TARGET_EMBEDDED: u8 = 1;
    const TARGET_CORE: u8 = 2;
    const TARGET_CORE_OFFLINE: u8 = 3;

    static TARGET: AtomicU8 = AtomicU8::new(TARGET_NONE);
    /// Wakes the watch parked while no window is seen and no call runs.
    static WATCH_WAKE: tokio::sync::Notify = tokio::sync::Notify::const_new();
    static CLIENT: OnceLock<Client> = OnceLock::new();
    static EMBEDDED: OnceLock<HandoffConnector> = OnceLock::new();

    struct Client {
        app: AppHandle,
        /// Ratspeak 1.x's folder, the package's data directory.
        root: PathBuf,
        /// The package's no-backup folder: the own host's lock and Core's claim.
        no_backup: PathBuf,
        /// `preferences.json`, resolved once: Tauri resolves app paths through
        /// the UI thread, which a follow must never wait on.
        preferences: Option<PathBuf>,
        version: &'static str,
        jobs: mpsc::Sender<Job>,
        follower: Arc<Follower>,
        inner: Mutex<Inner>,
    }

    struct Inner {
        facts: Facts,
        decision: Decision,
        visible: bool,
        call: bool,
        call_hold: Option<LinkHold>,
        /// Ratspeak Core's service was started for this time on screen.
        core_started: bool,
        /// Ratspeak Core's client is bound (or was asked to bind).
        core_bound: bool,
        /// Ratspeak Core's offline host is bound.
        offline_bound: bool,
        /// The profile's size, read once Ratspeak Core starts taking it.
        bytes: Option<u64>,
        sent: serde_json::Value,
    }

    enum Job {
        /// `retry` starts again after a failure: a return to the window, never the watch.
        Start {
            retry: bool,
        },
        Stop,
    }

    fn client() -> Option<&'static Client> {
        CLIENT.get()
    }

    impl Client {
        fn inner(&self) -> MutexGuard<'_, Inner> {
            lock(&self.inner)
        }
    }

    fn installed() -> bool {
        with_android_class(STANDALONE_CLASS, |env, class| {
            env.call_static_method(class, "installed", "()Z", &[])?.z()
        })
        .unwrap_or(false)
    }

    /// False while the installed Ratspeak Core is too old to take the profile.
    fn core_current() -> bool {
        with_android_class(STANDALONE_CLASS, |env, class| {
            env.call_static_method(class, "coreCurrent", "()Z", &[])?
                .z()
        })
        .unwrap_or(true)
    }

    /// Ratspeak Core's own answer, whether its agreement is accepted; `None`
    /// when it could not be asked.
    fn core_set_up() -> Option<bool> {
        with_android_class(STANDALONE_CLASS, |env, class| {
            env.call_static_method(class, "coreSetUp", "()I", &[])?.i()
        })
        .and_then(|answer| match answer {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        })
    }

    /// Ratspeak Core's client: `start` starts its service as well (only while
    /// this window is seen, as Android allows), else it only binds.
    fn use_core(start: bool) {
        let _ = with_android_class(STANDALONE_CLASS, |env, class| {
            env.call_static_method(class, "useCore", "(Z)V", &[start.into()])?
                .v()
        });
    }

    /// Bind (`on`) or let go of Ratspeak Core's offline host.
    fn use_offline(on: bool) {
        let _ = with_android_class(STANDALONE_CLASS, |env, class| {
            env.call_static_method(class, "useOffline", "(Z)V", &[on.into()])?
                .v()
        });
    }

    /// Ratspeak Core's own word on serving offline; no answer is no.
    fn offline_possible_in_core() -> bool {
        let answer = with_android_class(STANDALONE_CLASS, |env, class| {
            let answer = env
                .call_static_method(class, "offlinePossible", "()Ljava/lang/String;", &[])?
                .l()?;
            Ok(String::from(env.get_string(answer.into())?))
        })
        .unwrap_or_else(|| "-1 call_failed".into());
        let (ok, reason) = answer.split_once(' ').unwrap_or((answer.as_str(), ""));
        // Each change once: the follower asks every two seconds while the gate shows.
        static SAID: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
        let mut said = SAID.lock().unwrap_or_else(|error| error.into_inner());
        if said.as_deref() != Some(answer.as_str()) {
            tracing::info!(ok = ok == "1", reason, "Ratspeak Core's offline probe");
            *said = Some(answer.clone());
        }
        ok == "1"
    }

    /// The stops and failures Continue anyway follows: never a profile in
    /// use, a setup, an older Ratspeak or a package without its library.
    fn core_off_for(blocked: ratspeak_shell::Blocked) -> Option<crate::core_off::Off> {
        use crate::core_off::Off;
        use ratspeak_shell::Blocked;
        match blocked {
            Blocked::Stopped => Some(Off::Stopped),
            Blocked::Storage
            | Blocked::Handover
            | Blocked::AdoptFailed
            | Blocked::NewerDatabase => Some(Off::Failed),
            _ => None,
        }
    }

    fn profile() -> Profile {
        with_android_class(STANDALONE_CLASS, |env, class| {
            env.call_static_method(class, "profileState", "()I", &[])?
                .i()
        })
        .map_or(Profile::Holding, Profile::from_state)
    }

    fn no_backup_dir() -> Option<PathBuf> {
        with_android_class(STANDALONE_CLASS, |env, class| {
            let dir = env
                .call_static_method(class, "noBackupDir", "()Ljava/lang/String;", &[])?
                .l()?;
            Ok(String::from(
                env.get_string(jni::objects::JString::from(dir))?,
            ))
        })
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
    }

    /// The one connector every link connect goes through.
    fn connect() -> io::Result<OwnedFd> {
        match TARGET.load(Ordering::Acquire) {
            TARGET_EMBEDDED => (EMBEDDED
                .get()
                .ok_or_else(|| io::Error::from(io::ErrorKind::NotConnected))?)(
            ),
            // Core's client hands out the offline host's connections while it is bound.
            TARGET_CORE | TARGET_CORE_OFFLINE => android_host::open_connection(),
            _ => Err(io::Error::new(
                io::ErrorKind::NotConnected,
                "no host serves Ratspeak now",
            )),
        }
    }

    pub(crate) fn install(app: &AppHandle, version: &'static str) {
        let root = ratspeak_shell::data_root(app);
        let no_backup = no_backup_dir().unwrap_or_else(|| root.join("no_backup"));
        let _ = EMBEDDED.set(standalone::connector());
        ratspeak_ipc_client::set_handoff_connector(Box::new(connect));
        // This window says why no host serves; the shell's watch leaves the gate to it.
        android_host::set_app_watches(true);
        ratspeak_shell::install_at(
            app,
            ClientKind::Messenger,
            Endpoint::Handoff,
            &root,
            version,
        );
        let (jobs, queue) = mpsc::channel();
        let follower = Arc::new(Follower::default());
        let _ = CLIENT.set(Client {
            app: app.clone(),
            root,
            no_backup,
            preferences: preferences::path(app),
            version,
            jobs,
            follower: Arc::clone(&follower),
            inner: Mutex::new(Inner {
                facts: Facts::default(),
                decision: Decision::Get { existing: false },
                visible: true,
                call: false,
                call_hold: None,
                core_started: false,
                core_bound: false,
                offline_bound: false,
                bytes: None,
                sent: serde_json::Value::Null,
            }),
        });
        ratspeak_shell::on_visibility(app, |_app, visible| set_visible(visible));
        let _ = std::thread::Builder::new()
            .name("ratspeak-standalone".into())
            .spawn(move || run_jobs(queue));
        let _ = std::thread::Builder::new()
            .name("ratspeak-follow".into())
            .spawn(move || follower.run(follow));
        refresh();
        tauri::async_runtime::spawn(watch());
    }

    fn run_jobs(queue: mpsc::Receiver<Job>) {
        while let Ok(job) = queue.recv() {
            let Some(client) = client() else { continue };
            let wanted = {
                let inner = client.inner();
                target(inner.decision, inner.visible, inner.call) == Target::Embedded
            };
            match job {
                Job::Start { retry } if wanted => {
                    let offline = client.inner().decision == Decision::Offline { own: true };
                    match standalone::start(
                        &client.root,
                        &client.no_backup,
                        client.version,
                        retry,
                        offline,
                    ) {
                        standalone::Started::Serving | standalone::Started::Failed => {}
                        // Ratspeak Core is taking the profile: never start on it again.
                        standalone::Started::Claimed => refresh(),
                        standalone::Started::Busy => {
                            tracing::info!(
                                reason = "standalone_busy",
                                "the profile is being checked; trying again"
                            );
                        }
                    }
                }
                Job::Stop if !wanted => standalone::stop(),
                _ => {}
            }
        }
    }

    /// Ask for every fact to be read again and followed; never waits.
    pub(crate) fn refresh() {
        ask(false);
    }

    /// `retry`: the own host starts again after a failure.
    fn ask(retry: bool) -> u64 {
        client().map_or(0, |client| client.follower.ask(retry))
    }

    /// A page's question: the state once the follow it asked for has run.
    async fn answered(retry: bool) -> serde_json::Value {
        if let Some(client) = client() {
            let ticket = client.follower.ask(retry);
            let follower = Arc::clone(&client.follower);
            let _ =
                tauri::async_runtime::spawn_blocking(move || follower.wait(ticket, ANSWER_WAIT))
                    .await;
        }
        state()
    }

    /// The follower thread's one follow: read every fact and act on it.
    fn follow(retry: bool) {
        let Some(client) = client() else { return };
        let installed = installed();
        if !installed {
            // No Ratspeak Core can be pulling: a claim it left is void.
            crate::standalone_lock::clear_claim(&client.no_backup);
        }
        let attached = tauri::Manager::try_state::<Shell>(&client.app)
            .is_some_and(|shell| shell.link.state().is_attached());
        let (known, serving_core, offline_now) = {
            let inner = client.inner();
            (
                inner.facts.set_up,
                matches!(
                    inner.decision,
                    Decision::Client | Decision::Offline { own: false }
                ) && attached,
                matches!(inner.decision, Decision::Offline { .. }),
            )
        };
        // A Core that serves this link has its agreement; one that cannot be asked keeps its last answer.
        let set_up = installed && (serving_core || core_set_up().unwrap_or(known));
        let profile = profile();
        let stored = preferences::read_file(client.preferences.as_deref());
        let chosen = stored[STANDALONE_CHOSEN].as_bool() == Some(true);
        let link = tauri::Manager::try_state::<Shell>(&client.app).map(|shell| shell.link.state());
        // A full host serves: Ratspeak Core is on, so being off asks again.
        let cleared = link.as_ref().is_some_and(crate::core_off::clears_choice)
            && crate::core_off::chosen(&stored);
        if cleared {
            if let Some(path) = client.preferences.as_deref() {
                let _ = preferences::write_file(path, crate::core_off::CONTINUE, false.into());
            }
        }
        let core_off = (installed && set_up)
            .then(android_host::blocked)
            .flatten()
            .and_then(core_off_for);
        let offline_possible = crate::core_off::possible(core_off.is_some(), offline_now, || {
            if profile == Profile::Holding {
                standalone::offline_possible(&client.root)
            } else {
                offline_possible_in_core()
            }
        });
        let facts = Facts {
            installed,
            set_up,
            core_outdated: installed && !core_current(),
            profile,
            chosen,
            core_off,
            offline_chosen: !cleared && crate::core_off::chosen(&stored),
            offline_possible,
        };
        let mut inner = client.inner();
        inner.facts = facts;
        let decision = decide(&facts);
        let changed = decision != inner.decision;
        inner.decision = decision;
        let next = target(decision, inner.visible, inner.call);
        // Ratspeak Core runs for Ratspeak only once it is set up: its service is started
        // for each time on screen, and bound otherwise.
        // Ratspeak Core's offline host is bound only while the window is seen.
        let offline_bind = (next == Target::CoreOffline) != inner.offline_bound;
        inner.offline_bound = next == Target::CoreOffline;
        let core = if decision == (Decision::Offline { own: false }) {
            // Bound for its state, never started: the person stopped it.
            let bind = !inner.core_bound;
            inner.core_bound = true;
            bind.then_some(false)
        } else if decision == Decision::Client {
            let start = inner.visible && !inner.core_started;
            let bind = !inner.core_bound;
            inner.core_started |= start;
            inner.core_bound = true;
            (start || bind).then_some(start)
        } else {
            inner.core_started = false;
            inner.core_bound = false;
            None
        };
        let failure = standalone::failure();
        if decision == Decision::Client && facts.profile == Profile::Holding {
            if inner.bytes.is_none() {
                inner.bytes = Some(standalone::profile_bytes(&client.root));
            }
        } else {
            inner.bytes = None;
        }
        let state = state_json(
            decision,
            &facts,
            failure
                .as_ref()
                .map(|(reason, short_by)| (*reason, *short_by)),
            inner.bytes,
        );
        let announce = state != inner.sent;
        if announce {
            inner.sent = state.clone();
        }
        drop(inner);
        if let Some(start) = core {
            use_core(start);
        }
        if offline_bind {
            use_offline(next == Target::CoreOffline);
        }
        let previous = TARGET.swap(
            match next {
                Target::None => TARGET_NONE,
                Target::Embedded => TARGET_EMBEDDED,
                Target::Core => TARGET_CORE,
                Target::CoreOffline => TARGET_CORE_OFFLINE,
            },
            Ordering::AcqRel,
        );
        let _ = client.jobs.send(if next == Target::Embedded {
            Job::Start { retry }
        } else {
            Job::Stop
        });
        if let Some(shell) = tauri::Manager::try_state::<Shell>(&client.app) {
            crate::core_off::publish(
                &shell,
                offers_offline(&facts),
                facts.core_off,
                crate::core_off::Action::TurnOn,
            );
            if !shell.link.state().is_attached() {
                shell.set_blocked(blocked(decision));
            }
            if changed || previous != TARGET.load(Ordering::Acquire) {
                shell.link.reconnect_now();
            }
        }
        if announce {
            let _ = client.app.emit(STATE_EVENT, state);
        }
    }

    /// Why no host serves now, in the gate's words.
    fn blocked(decision: Decision) -> Option<ratspeak_shell::Blocked> {
        match decision {
            Decision::Client => android_host::blocked(),
            Decision::Standalone
            | Decision::Setup { standalone: true }
            | Decision::Offline { own: true } => standalone::blocked(),
            // Core's offline host says why itself once bound; until then, connecting.
            Decision::Offline { own: false } => None,
            Decision::Setup { standalone: false } | Decision::Missing | Decision::Get { .. } => {
                None
            }
        }
    }

    /// Reads the facts every [`WATCH`] while the window is seen or a call runs;
    /// parked otherwise, since the window's return asks for a follow itself.
    async fn watch() {
        loop {
            let watching = client().is_some_and(|client| {
                let inner = client.inner();
                inner.visible || inner.call
            });
            if !watching {
                WATCH_WAKE.notified().await;
                continue;
            }
            tokio::time::sleep(WATCH).await;
            refresh();
        }
    }

    pub(crate) fn state() -> serde_json::Value {
        client().map_or(serde_json::Value::Null, |client| {
            client.inner().sent.clone()
        })
    }

    /// Continue anyway and the banner's Turn on, for `core_off`.
    pub(crate) mod core_off {
        use ratspeak_shell::{android_host, ShellError};
        use tauri::AppHandle;

        pub(crate) async fn continue_offline(_app: &AppHandle) -> Result<(), ShellError> {
            super::refresh();
            Ok(())
        }

        /// Core's service starts its full host, which stops the offline one
        /// first, or claims a profile still here before its move.
        pub(crate) async fn turn_on(_app: &AppHandle) -> Result<(), ShellError> {
            let started = tauri::async_runtime::spawn_blocking(android_host::start)
                .await
                .unwrap_or(false);
            super::refresh();
            if started {
                Ok(())
            } else {
                Err(ShellError::internal("Could not turn on Ratspeak Core"))
            }
        }
    }

    /// A call keeps Ratspeak's own host, and the link that is its audio device, while it lasts.
    pub(crate) fn set_call(active: bool) {
        let Some(client) = client() else { return };
        let hold = active
            .then(|| tauri::Manager::try_state::<Shell>(&client.app).map(|shell| shell.link.hold()))
            .flatten();
        let standalone = {
            let mut inner = client.inner();
            inner.call = active;
            if !active {
                inner.call_hold = None;
            } else if inner.call_hold.is_none() {
                inner.call_hold = hold;
            }
            matches!(
                inner.decision,
                Decision::Standalone | Decision::Setup { standalone: true }
            )
        };
        if active {
            WATCH_WAKE.notify_one();
        }
        // With Ratspeak Core the call only holds the link; the own host is never consulted.
        if standalone {
            refresh();
        }
    }

    /// The window's visibility, reported on the UI thread: only asks.
    fn set_visible(visible: bool) {
        let Some(client) = client() else { return };
        {
            let mut inner = client.inner();
            inner.visible = visible;
            if !visible {
                inner.core_started = false;
            }
        }
        if visible {
            WATCH_WAKE.notify_one();
        }
        ask(visible);
    }

    #[unsafe(no_mangle)]
    extern "system" fn Java_org_ratspeak_android_RatspeakStandalone_nativeCallActive(
        _env: jni::JNIEnv,
        _class: jni::objects::JClass,
        active: jni::sys::jboolean,
    ) {
        set_call(active != 0);
    }

    #[tauri::command]
    pub(crate) async fn android_client_state() -> serde_json::Value {
        answered(false).await
    }

    /// The get screen's skip: "Use Ratspeak without it" or "Keep using Ratspeak".
    #[tauri::command]
    pub(crate) async fn android_choose_standalone() -> Result<serde_json::Value, ShellError> {
        let path = client()
            .and_then(|client| client.preferences.clone())
            .ok_or_else(|| ShellError::internal("No folder for this app's preferences"))?;
        tauri::async_runtime::spawn_blocking(move || {
            preferences::write_file(&path, STANDALONE_CHOSEN, true.into())
        })
        .await
        .map_err(|_| ShellError::internal("Could not save the preference"))?
        .map_err(|_| ShellError::internal("Could not save the preference"))?;
        Ok(answered(true).await)
    }

    /// a-space and the move's failure: Ratspeak Core starts again and takes the profile.
    #[tauri::command]
    pub(crate) async fn android_core_retry() -> serde_json::Value {
        let _ = tauri::async_runtime::spawn_blocking(android_host::start).await;
        answered(false).await
    }

    /// The own host's failure screen: Try again.
    #[tauri::command]
    pub(crate) async fn android_standalone_retry() -> serde_json::Value {
        answered(true).await
    }

    /// Open Ratspeak's own encrypted data, whose key this phone lost, with a
    /// recovery phrase or an exported identity, then start its host.
    #[tauri::command]
    pub(crate) async fn host_recover(
        secret: Secret,
        pin: Option<Secret>,
    ) -> Result<serde_json::Value, ShellError> {
        let failed = || ratspeak_shell::recovery::refused("failed");
        let client = client().ok_or_else(failed)?;
        tauri::async_runtime::spawn_blocking(move || {
            standalone::recover(&client.root, &client.no_backup, &secret, pin.as_ref())
        })
        .await
        .map_err(|_| failed())??;
        Ok(answered(true).await)
    }

    /// Open Ratspeak's own data with its passcode, the first time since the
    /// phone started, then start its host.
    #[tauri::command]
    pub(crate) async fn host_unlock(passcode: Secret) -> Result<serde_json::Value, ShellError> {
        let failed = || ratspeak_shell::recovery::refused("failed");
        let client = client().ok_or_else(failed)?;
        tauri::async_runtime::spawn_blocking(move || {
            standalone::unlock(&client.root, &client.no_backup, &passcode)
        })
        .await
        .map_err(|_| failed())??;
        Ok(answered(true).await)
    }

    /// Delete Ratspeak's own encrypted data, which nothing here opens, and
    /// begin again.
    #[tauri::command]
    pub(crate) async fn host_start_over() -> Result<serde_json::Value, ShellError> {
        let failed = || ratspeak_shell::recovery::refused("failed");
        let client = client().ok_or_else(failed)?;
        tauri::async_runtime::spawn_blocking(move || {
            standalone::start_over(&client.root, &client.no_backup)
        })
        .await
        .map_err(|_| failed())??;
        Ok(answered(true).await)
    }

    /// The device's memory warning reaches the own host too.
    #[unsafe(no_mangle)]
    extern "system" fn Java_org_ratspeak_android_RatspeakStandalone_nativeMemoryPressure(
        _env: jni::JNIEnv,
        _class: jni::objects::JClass,
    ) {
        standalone::memory_pressure();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn each_launch_finds_its_mode_and_core_wins_once_set_up() {
        use Decision::*;
        use Profile::*;
        let facts = |installed, set_up, profile, chosen| Facts {
            installed,
            set_up,
            profile,
            chosen,
            ..Facts::default()
        };
        #[rustfmt::skip]
        let rows = [
            ("new install", facts(false, false, None, false), Get { existing: false }),
            ("v1.1.1 user updates", facts(false, false, Holding, false), Get { existing: true }),
            ("chose standalone", facts(false, false, None, true), Standalone),
            ("standalone with an identity", facts(false, false, Holding, true), Standalone),
            ("core installed, not set up, nothing here", facts(true, false, None, false), Setup { standalone: false }),
            ("core installed, not set up, a profile waits", facts(true, false, Holding, false), Setup { standalone: false }),
            ("core installed, not set up, limited mode in use", facts(true, false, Holding, true), Setup { standalone: true }),
            ("core's data cleared after the move", facts(true, false, HandedOver, true), Setup { standalone: false }),
            ("core set up, nothing here", facts(true, true, None, false), Client),
            ("core set up, standalone's profile waits", facts(true, true, Holding, true), Client),
            ("core set up after the move", facts(true, true, HandedOver, true), Client),
            ("core removed after the move", facts(false, false, HandedOver, true), Missing),
            ("core removed after the move, never chose", facts(false, false, HandedOver, false), Missing),
        ];
        for (name, facts, expected) in rows {
            assert_eq!(decide(&facts), expected, "{name}");
        }
    }

    #[test]
    fn a_held_profile_waits_for_ratspeak_core_1_0_1() {
        let outdated = |profile, chosen| Facts {
            installed: true,
            set_up: true,
            core_outdated: true,
            profile,
            chosen,
            ..Facts::default()
        };
        // Never its client while it would lose the move's folders; the own host keeps serving if in use.
        assert_eq!(
            decide(&outdated(Profile::Holding, false)),
            Decision::Setup { standalone: false }
        );
        assert_eq!(
            decide(&outdated(Profile::Holding, true)),
            Decision::Setup { standalone: true }
        );
        let state = state_json(
            decide(&outdated(Profile::Holding, false)),
            &outdated(Profile::Holding, false),
            None,
            None,
        );
        assert_eq!(
            (state["mode"].as_str(), state["outdated"].as_bool()),
            (Some("setup"), Some(true))
        );
        // A Core that already holds the profile, or a profile with nothing to move, is used as before.
        for profile in [Profile::HandedOver, Profile::None] {
            let facts = outdated(profile, false);
            assert_eq!(decide(&facts), Decision::Client, "{profile:?}");
            assert_eq!(
                state_json(Decision::Client, &facts, None, None)["outdated"],
                false
            );
        }
    }

    #[test]
    fn the_own_host_runs_only_while_seen_or_in_a_call_and_never_beside_core() {
        use Decision::*;
        for decision in [Standalone, Setup { standalone: true }] {
            assert_eq!(
                target(decision, true, false),
                Target::Embedded,
                "{decision:?}"
            );
            assert_eq!(
                target(decision, false, true),
                Target::Embedded,
                "{decision:?}"
            );
            assert_eq!(target(decision, false, false), Target::None, "{decision:?}");
        }
        for decision in [Client, Missing] {
            for (visible, call) in [(true, false), (false, true), (true, true)] {
                assert_eq!(
                    target(decision, visible, call),
                    Target::Core,
                    "{decision:?}"
                );
            }
        }
        // Core is never reached before its own setup.
        for decision in [
            Setup { standalone: false },
            Get { existing: true },
            Get { existing: false },
        ] {
            assert_eq!(target(decision, true, true), Target::None, "{decision:?}");
        }
        assert_ne!(target(Setup { standalone: true }, true, true), Target::Core);
    }

    #[test]
    fn continue_anyway_follows_a_stopped_core_with_its_host_or_ratspeaks() {
        use crate::core_off::Off;
        use Decision::*;
        let stopped = Facts {
            installed: true,
            set_up: true,
            profile: Profile::HandedOver,
            core_off: Some(Off::Stopped),
            offline_possible: true,
            ..Facts::default()
        };
        let chosen = Facts {
            offline_chosen: true,
            ..stopped
        };
        #[rustfmt::skip]
        let rows: [(&str, Facts, bool, Decision); 7] = [
            ("stopped: the gate offers it", stopped, true, Client),
            ("stopped, chosen: Core's offline host", chosen, true, Offline { own: false }),
            ("stopped before the move, chosen: Ratspeak's own", Facts { profile: Profile::Holding, ..chosen }, true, Offline { own: true }),
            ("failed, chosen", Facts { core_off: Some(Off::Failed), ..chosen }, true, Offline { own: false }),
            ("not possible: hidden", Facts { offline_possible: false, ..chosen }, false, Client),
            ("serving or busy: not offered", Facts { core_off: None, ..chosen }, false, Client),
            ("not set up: Core's setup first", Facts { set_up: false, ..chosen }, false, Setup { standalone: false }),
        ];
        for (name, facts, offered, expected) in rows {
            assert_eq!(offers_offline(&facts), offered, "{name}");
            assert_eq!(decide(&facts), expected, "{name}");
        }
        let core = Offline { own: false };
        let own = Offline { own: true };
        assert_eq!(target(core, true, false), Target::CoreOffline);
        assert_eq!(target(own, true, false), Target::Embedded);
        for decision in [core, own] {
            assert_eq!(target(decision, false, false), Target::None, "{decision:?}");
            assert_eq!(
                target(decision, false, true),
                Target::None,
                "a call keeps neither"
            );
        }
        assert_eq!(state_json(core, &chosen, None, None)["mode"], "client");
    }

    #[test]
    fn the_page_reads_the_mode_the_profile_and_the_own_hosts_failure() {
        use serde_json::json;
        let facts = Facts {
            installed: false,
            set_up: false,
            profile: Profile::Holding,
            chosen: false,
            ..Facts::default()
        };
        assert_eq!(
            state_json(Decision::Get { existing: true }, &facts, None, None),
            json!({ "installed": false, "set_up": false, "mode": "get", "existing": true, "profile": "holding", "outdated": false, "failure": null, "bytes": null })
        );
        let chosen = Facts {
            chosen: true,
            ..facts
        };
        assert_eq!(
            state_json(
                Decision::Standalone,
                &chosen,
                Some(("no_space", Some(120))),
                None
            )["failure"],
            json!({ "reason": "no_space", "short_by": 120 })
        );
        let moved = Facts {
            profile: Profile::HandedOver,
            ..facts
        };
        assert_eq!(
            state_json(Decision::Missing, &moved, None, None)["mode"],
            json!("missing")
        );
        let waiting = Facts {
            installed: true,
            ..facts
        };
        let setup = state_json(Decision::Setup { standalone: false }, &waiting, None, None);
        assert_eq!(setup["mode"], json!("setup"));
        assert_eq!(setup["existing"], json!(true));
        assert_eq!(setup["set_up"], json!(false));
        let installed = Facts {
            installed: true,
            set_up: true,
            ..facts
        };
        assert_eq!(
            state_json(Decision::Client, &installed, None, Some(312))["bytes"],
            json!(312)
        );
        assert_eq!(Profile::from_state(0), Profile::None);
        assert_eq!(Profile::from_state(1), Profile::Holding);
        assert_eq!(Profile::from_state(2), Profile::HandedOver);
        assert_eq!(
            Profile::from_state(3),
            Profile::Holding,
            "busy is still held"
        );
    }

    /// The UI thread's visibility report, a call and the watch only ask: with the
    /// follow held on a lock (as a JNI call, Ratspeak Core's answer or the own
    /// host's lock would hold it), every ask still returns at once, and one
    /// follow then answers them all.
    #[test]
    fn no_entry_waits_on_a_follow_and_one_follow_answers_every_ask() {
        let follower = Arc::new(Follower::default());
        let held = Arc::new(Mutex::new(()));
        let runs = Arc::new(Mutex::new(Vec::new()));
        let guard = lock(&held);
        {
            let (follower, held, runs) =
                (Arc::clone(&follower), Arc::clone(&held), Arc::clone(&runs));
            std::thread::spawn(move || {
                follower.run(|retry| {
                    let _held = lock(&held);
                    lock(&runs).push(retry);
                })
            });
        }
        let first = follower.ask(false);
        // The first follow is now waiting on the lock.
        std::thread::sleep(Duration::from_millis(50));
        let started = Instant::now();
        let mut last = first;
        for index in 0..200 {
            last = follower.ask(index == 100);
        }
        assert!(
            started.elapsed() < Duration::from_millis(50),
            "asks waited on a held follow: {:?}",
            started.elapsed()
        );
        assert!(!follower.wait(first, Duration::from_millis(50)), "held");
        drop(guard);
        assert!(follower.wait(last, Duration::from_secs(5)));
        let runs = lock(&runs).clone();
        assert_eq!(
            runs.len(),
            2,
            "the held follow, then one for every ask since"
        );
        assert!(runs[1], "a retry asked meanwhile is kept");
        assert!(follower.wait(first, Duration::ZERO));
    }

    #[test]
    fn a_follow_covers_only_the_asks_made_before_it_began() {
        let follower = Follower::default();
        assert!(follower.wait(0, Duration::ZERO));
        let ticket = follower.ask(true);
        assert_eq!(follower.next(0), (ticket, true));
        let later = follower.ask(false);
        follower.finished(ticket);
        assert!(follower.wait(ticket, Duration::ZERO));
        assert!(!follower.wait(later, Duration::from_millis(10)));
        assert_eq!(
            follower.next(ticket),
            (later, false),
            "a retry is taken once"
        );
    }
}
