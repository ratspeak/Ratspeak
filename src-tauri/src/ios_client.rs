//! iOS: where this window's host runs. With Ratspeak Core
//! installed, Ratspeak is its client: it connects as the messenger at the App
//! Group's socket, where the host in Ratspeak Core's packet tunnel listens,
//! and the gate says why none answers from what the tunnel publishes there.
//! Without it, Ratspeak runs its own host on its private folder
//! (`ios_standalone`) while it is open, after the get screen's skip. Once
//! Ratspeak Core is installed, a profile with an identity moves to it,
//! once: the host stops, the profile is staged in the group by renames, and
//! Ratspeak deletes its copy only after Ratspeak Core's receipt. Every
//! state is read back from disk, so a kill at any step resumes.
//!
//! The link reaches every host through one hand-off connector that follows
//! the mode, so a mode can change without a new link.

/// How far the move's staging got, as `ios_standalone::staging` reads it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum Staging {
    #[default]
    None,
    /// Started and interrupted: resumed without asking again.
    Partial,
    /// The offer, waiting for Ratspeak Core.
    Complete,
}

/// What decides the mode, read at each launch and each return.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Facts {
    /// Ratspeak Core is installed and its App Group reachable.
    pub installed: bool,
    pub private_identity: bool,
    pub staging: Staging,
    /// Ratspeak Core's receipt for what was staged.
    pub received: bool,
    /// The group holds Ratspeak Core's profile.
    pub group_profile: bool,
    /// "Use without it" was chosen.
    pub chosen: bool,
    /// Ratspeak Core was installed once (decision 2a).
    pub network_seen: bool,
    /// The installed Ratspeak Core cannot open this Ratspeak's profile yet.
    pub core_older: bool,
    /// Ratspeak Core left the staged profile: it is newer than it opens.
    pub refused: bool,
    /// "Use Ratspeak on its own" after Ratspeak Core was deleted.
    pub fallback: bool,
    /// Continue anyway was chosen, until a full host next serves.
    pub offline_chosen: bool,
    /// The tunnel is starting or serving, or asked for the profile.
    pub tunnel_up: bool,
    /// The group's profile can be served offline: an identity with no PIN or
    /// key, at exactly this build's schema.
    pub offline_possible: bool,
    /// Why Ratspeak Core is off, when it is one of the gates the line follows.
    pub core_off: Option<crate::core_off::Off>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Decision {
    Client,
    /// Ratspeak Core took the profile: delete Ratspeak's copy, then client.
    Release,
    /// Ratspeak's own host; `chosen` false shows the get screen first, whose
    /// update variant `existing` picks.
    Standalone {
        chosen: bool,
        existing: bool,
    },
    /// The Move card.
    Offer,
    /// Ratspeak Core is older than this profile: Ratspeak's own host serves
    /// until it is updated, and nothing is staged.
    CoreOlder,
    /// Staging was interrupted: finish it.
    Resume,
    /// Staged: open Ratspeak Core to finish.
    Waiting,
    /// Staged, and Ratspeak Core said it is too old for it.
    Refused,
    /// Ratspeak Core was deleted: Ratspeak's own host serves the profile it
    /// left in the group, under the same owner lock, until it is back.
    Fallback,
    /// Ratspeak Core is off and Continue anyway was chosen: Ratspeak's
    /// offline host serves the group's profile while Ratspeak is in front.
    Offline,
}

/// The gate offers Continue anyway.
pub(crate) fn offers_offline(facts: &Facts) -> bool {
    facts.installed
        && facts.group_profile
        && facts.offline_possible
        && facts.core_off.is_some()
        && !facts.tunnel_up
}

pub(crate) fn decide(facts: &Facts) -> Decision {
    if facts.received {
        return Decision::Release;
    }
    match facts.staging {
        Staging::Complete if facts.refused => return Decision::Refused,
        Staging::Complete => return Decision::Waiting,
        Staging::Partial => return Decision::Resume,
        Staging::None => {}
    }
    if facts.installed && facts.private_identity {
        return if facts.core_older {
            Decision::CoreOlder
        } else {
            Decision::Offer
        };
    }
    // Ratspeak Core's data stays in the group after it is deleted (decision 5).
    if !facts.installed && facts.group_profile && facts.fallback {
        return Decision::Fallback;
    }
    if facts.offline_chosen && offers_offline(facts) {
        return Decision::Offline;
    }
    // Once Ratspeak Core was here, Ratspeak is only its client (2a), unless it was deleted before the profile moved.
    let never_moved = facts.private_identity && !facts.installed && !facts.group_profile;
    if !never_moved && (facts.installed || facts.group_profile || facts.network_seen) {
        return Decision::Client;
    }
    Decision::Standalone {
        chosen: facts.chosen,
        existing: facts.private_identity,
    }
}

/// Where the hand-off connector goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Target {
    None,
    /// Ratspeak's own host, on its private folder.
    Embedded,
    /// Ratspeak's own host, on the profile Ratspeak Core left in the group.
    EmbeddedGroup,
    /// Ratspeak's offline host, on Ratspeak Core's group profile.
    OfflineGroup,
    Group,
}

/// The standalone host serves until the move's tap stops it.
pub(crate) fn target(decision: Decision, moving: bool) -> Target {
    match decision {
        Decision::Client => Target::Group,
        Decision::Fallback => Target::EmbeddedGroup,
        Decision::Offline if !moving => Target::OfflineGroup,
        Decision::Standalone { chosen: true, .. } | Decision::Offer | Decision::CoreOlder
            if !moving =>
        {
            Target::Embedded
        }
        _ => Target::None,
    }
}

/// The move's progress in this run; what was staged is read from disk.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum MovePhase {
    #[default]
    Idle,
    Moving,
    Failed {
        reason: &'static str,
        detail: String,
    },
}

/// `no_space` for a full disk, `other` for anything else.
pub(crate) fn move_failure(error: &std::io::Error) -> MovePhase {
    let reason = if error.kind() == std::io::ErrorKind::StorageFull {
        "no_space"
    } else {
        "other"
    };
    MovePhase::Failed {
        reason,
        detail: format!("{:?}: {error}", error.kind()),
    }
}

/// `ios_client_state` for the page (`ios_client.js`).
pub(crate) fn state_json(
    decision: Decision,
    phase: &MovePhase,
    installed: bool,
) -> serde_json::Value {
    use serde_json::json;
    let mode = match decision {
        Decision::Client | Decision::Offline => "client",
        Decision::Standalone { .. } | Decision::Fallback => "standalone",
        Decision::Release
        | Decision::Offer
        | Decision::CoreOlder
        | Decision::Resume
        | Decision::Waiting
        | Decision::Refused => "move",
    };
    let standalone = match decision {
        Decision::Standalone { chosen, existing } => {
            json!({ "chosen": chosen, "existing": existing })
        }
        Decision::Fallback => json!({ "chosen": true, "existing": true, "fallback": true }),
        _ => serde_json::Value::Null,
    };
    let stage = match (decision, phase) {
        (_, MovePhase::Moving) | (Decision::Resume, _) => "moving",
        (_, MovePhase::Failed { .. }) => "failed",
        (Decision::Offer, _) => "offer",
        (Decision::CoreOlder, _) => "core_older",
        (Decision::Refused, _) => "refused",
        (Decision::Waiting | Decision::Release, _) => "waiting",
        _ => "",
    };
    let moving = match phase {
        MovePhase::Failed { reason, detail } if !stage.is_empty() => {
            json!({ "phase": stage, "reason": reason, "detail": detail })
        }
        _ if !stage.is_empty() => json!({ "phase": stage }),
        _ => serde_json::Value::Null,
    };
    json!({
        "installed": installed,
        "mode": mode,
        "standalone": standalone,
        "move": moving,
    })
}

/// `ratspeak://move`: Ratspeak Core's first run asking Ratspeak to bring its data.
pub(crate) fn is_move_link(link: &str) -> bool {
    url::Url::parse(link).is_ok_and(|url| {
        url.scheme() == "ratspeak"
            && url.host_str() == Some("move")
            && matches!(url.path(), "" | "/")
            && url.query().is_none()
            && url.fragment().is_none()
    })
}

/// Only Ratspeak Core's granted `ratspeak://move` starts the Move; any other
/// app's leaves the Move to its tap.
pub(crate) fn starts_move(opened: &[crate::ios_alerts::link_grant::Opened]) -> bool {
    opened
        .iter()
        .any(|opened| opened.granted && is_move_link(opened.url.as_str()))
}

#[cfg(target_os = "ios")]
pub(crate) use glue::*;

#[cfg(target_os = "ios")]
mod glue {
    use std::io;
    use std::os::fd::OwnedFd;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
    use std::sync::mpsc;
    use std::sync::{Mutex, MutexGuard, OnceLock};
    use std::time::Duration;

    use objc2::msg_send;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{AnyClass, AnyObject};
    use ratspeak_ipc_client::{api::Secret, Endpoint, HandoffConnector, LinkHold};
    use ratspeak_shell::ios_group::{self, GroupPaths};
    use ratspeak_shell::{preferences, ClientKind, Shell};
    use tauri::{AppHandle, Emitter, Manager};

    use super::*;
    use crate::ios_standalone as standalone;

    /// Preferences kept in the app's own `preferences.json`.
    const STANDALONE_CHOSEN: &str = "standalone_chosen";
    const NETWORK_SEEN: &str = "network_seen";
    /// "Use Ratspeak on its own" after Ratspeak Core was deleted; cleared on its return.
    const FALLBACK_CHOSEN: &str = "fallback_chosen";
    /// Emitted with `ios_client_state` whenever it changes.
    pub(crate) const STATE_EVENT: &str = "ios_client_state";
    /// How often the gate and the move's receipt are read while they matter.
    const WATCH: Duration = Duration::from_secs(2);

    const TARGET_NONE: u8 = 0;
    const TARGET_EMBEDDED: u8 = 1;
    const TARGET_GROUP: u8 = 2;
    const TARGET_EMBEDDED_GROUP: u8 = 3;
    const TARGET_OFFLINE_GROUP: u8 = 4;
    /// The tunnel's yield holds the offline host off while the tunnel takes
    /// the profile, before its `host-state.json` says so.
    const YIELD_HOLD: Duration = Duration::from_secs(30);
    /// Ratspeak Core's tunnel posts it as its host starts.
    const YIELD_NOTIFICATION: &std::ffi::CStr = c"org.ratspeak.core.host.yield";

    static TARGET: AtomicU8 = AtomicU8::new(TARGET_NONE);
    /// `ratspeak://move` arrived; the Move starts once it is offered.
    static MOVE_REQUESTED: AtomicBool = AtomicBool::new(false);
    static CLIENT: OnceLock<Client> = OnceLock::new();
    static EMBEDDED: OnceLock<HandoffConnector> = OnceLock::new();
    static YIELDED: Mutex<Option<std::time::Instant>> = Mutex::new(None);

    struct Client {
        app: AppHandle,
        /// Ratspeak 1.x's folder (`app_data_dir`), adopted in place.
        private: PathBuf,
        group: Option<GroupPaths>,
        version: &'static str,
        jobs: mpsc::Sender<Job>,
        inner: Mutex<Inner>,
    }

    struct Inner {
        installed: bool,
        decision: Decision,
        phase: MovePhase,
        visible: bool,
        /// A call keeps Ratspeak's own host past a trip to the background.
        call: bool,
        /// A call keeps the link, and with it the host's audio device, too:
        /// iOS runs a backgrounded process while its call's audio plays.
        call_hold: Option<LinkHold>,
        sent: serde_json::Value,
    }

    /// The host's start, stop and the move run one at a time, off the main thread.
    enum Job {
        Start,
        Stop,
        Move,
        Release,
        /// Tell Ratspeak Core what this Ratspeak holds (`ratspeak-state.json`).
        Summary,
    }

    fn client() -> Option<&'static Client> {
        CLIENT.get()
    }

    impl Client {
        fn inner(&self) -> MutexGuard<'_, Inner> {
            self.inner.lock().unwrap_or_else(|error| error.into_inner())
        }

        fn network_root(&self) -> Option<PathBuf> {
            self.group.as_ref().map(GroupPaths::data_root)
        }

        fn preference(&self, key: &str) -> bool {
            preferences::read(&self.app)[key].as_bool() == Some(true)
        }

        fn facts(&self, installed: bool, offline_now: bool) -> Facts {
            let root = self.network_root();
            let staging = root
                .as_deref()
                .map(|root| standalone::staging(root).unwrap_or(Staging::None))
                .unwrap_or_default();
            let private_identity = crate::profile::has_identity(&self.private);
            Facts {
                installed,
                private_identity,
                staging,
                received: root.as_deref().is_some_and(standalone::received),
                group_profile: self.group.as_ref().is_some_and(GroupPaths::has_profile),
                chosen: self.preference(STANDALONE_CHOSEN),
                network_seen: self.preference(NETWORK_SEEN),
                core_older: installed && private_identity && self.core_older(),
                refused: root.as_deref().is_some_and(standalone::refused),
                fallback: self.preference(FALLBACK_CHOSEN),
                ..self.offline_facts(installed, offline_now)
            }
        }

        /// How long the link has found no host at the tunnel's socket.
        fn refused_for(&self) -> Option<std::time::Duration> {
            self.app
                .try_state::<Shell>()
                .and_then(|shell| shell.link.refused_for())
        }

        /// Continue anyway's facts, from what the tunnel publishes and the
        /// group's profile, read without writing.
        fn offline_facts(&self, installed: bool, offline_now: bool) -> Facts {
            use crate::core_off::Off;
            use ratspeak_shell::Blocked;
            let Some(group) = self.group.as_ref() else {
                return Facts::default();
            };
            let published = group.published().unanswered(self.refused_for());
            let group_profile = group.has_profile();
            let core_off = match ios_group::client_blocked(installed, &published, group_profile) {
                Some(Blocked::Stopped | Blocked::NotAdded) => Some(Off::Stopped),
                Some(Blocked::Superseded) => Some(Off::VpnTaken),
                Some(Blocked::Failed) => Some(Off::Failed),
                _ => None,
            };
            let yielded = lock(&YIELDED).is_some_and(|at| at.elapsed() < YIELD_HOLD);
            let tunnel_up = yielded
                || matches!(
                    published,
                    ios_group::Published::Host {
                        phase: ios_group::Phase::Starting | ios_group::Phase::Serving,
                        ..
                    }
                );
            let root = group.data_root();
            let offline_possible = !tunnel_up
                && crate::core_off::possible(core_off.is_some(), offline_now, || {
                    group_profile
                        && crate::profile::has_identity(&root)
                        && standalone::offline_possible(&root)
                });
            Facts {
                offline_chosen: crate::core_off::chosen(&preferences::read(&self.app)),
                tunnel_up,
                offline_possible,
                core_off,
                ..Facts::default()
            }
        }

        /// The installed Ratspeak Core cannot open this profile: it published a
        /// lower newest schema, or predates encryption.
        fn core_older(&self) -> bool {
            let Some(group) = self.group.as_ref() else {
                return false;
            };
            !group.published_build().opens(
                standalone::schema(&self.private),
                standalone::encrypted(&self.private),
            )
        }
    }

    /// The one connector every link connect goes through.
    fn connect() -> io::Result<OwnedFd> {
        match TARGET.load(Ordering::Acquire) {
            TARGET_EMBEDDED | TARGET_EMBEDDED_GROUP | TARGET_OFFLINE_GROUP => {
                (EMBEDDED.get().ok_or_else(not_serving)?)()
            }
            TARGET_GROUP => {
                let socket = client()
                    .and_then(|client| client.group.as_ref())
                    .map(GroupPaths::socket)
                    .ok_or_else(not_serving)?;
                std::os::unix::net::UnixStream::connect(socket).map(OwnedFd::from)
            }
            _ => Err(not_serving()),
        }
    }

    fn not_serving() -> io::Error {
        io::Error::new(io::ErrorKind::NotConnected, "no host serves Ratspeak now")
    }

    pub(crate) fn install(app: &AppHandle, version: &'static str) {
        let private = app.path().app_data_dir().unwrap_or_default();
        let group = ios_group::paths();
        if group.is_none() {
            tracing::info!(
                reason = "no_app_group",
                "no App Group; Ratspeak runs on its own"
            );
        }
        let _ = EMBEDDED.set(standalone::connector());
        ratspeak_ipc_client::set_handoff_connector(Box::new(connect));
        ratspeak_shell::install_at(
            app,
            ClientKind::Messenger,
            Endpoint::Handoff,
            &private,
            version,
        );

        let (jobs, queue) = mpsc::channel();
        let installed = group.is_some() && can_open(ios_group::NETWORK_APP_URL);
        let _ = CLIENT.set(Client {
            app: app.clone(),
            private,
            group,
            version,
            jobs,
            inner: Mutex::new(Inner {
                installed,
                decision: Decision::Standalone {
                    chosen: false,
                    existing: false,
                },
                phase: MovePhase::Idle,
                visible: true,
                call: false,
                call_hold: None,
                sent: serde_json::Value::Null,
            }),
        });
        ratspeak_shell::on_visibility(app, |_app, visible| set_visible(visible));
        let _ = std::thread::Builder::new()
            .name("ratspeak-standalone".into())
            .spawn(move || run_jobs(queue));
        refresh(Some(installed));
        if let Some(client) = client() {
            let _ = client.jobs.send(Job::Summary);
        }
        observe_yield();
        tauri::async_runtime::spawn(watch());
    }

    fn run_jobs(queue: mpsc::Receiver<Job>) {
        while let Ok(job) = queue.recv() {
            let Some(client) = client() else { continue };
            match job {
                Job::Start => {
                    let (visible, wanted) = {
                        let inner = client.inner();
                        (
                            inner.visible,
                            target(inner.decision, inner.phase == MovePhase::Moving),
                        )
                    };
                    match (visible, wanted) {
                        (true, Target::Embedded) => {
                            standalone::start(&client.private, client.version, true)
                        }
                        // Ratspeak Core's own profile: already adopted, never 1.x data.
                        (true, Target::EmbeddedGroup) => {
                            if let Some(root) = client.network_root() {
                                standalone::start(&root, client.version, false)
                            }
                        }
                        (true, Target::OfflineGroup) => {
                            if let Some(root) = client.network_root() {
                                standalone::start_offline(&root, client.version)
                            }
                        }
                        _ => {}
                    }
                }
                Job::Stop => {
                    let keep = {
                        let inner = client.inner();
                        let wanted = target(inner.decision, inner.phase == MovePhase::Moving);
                        // Nothing keeps the offline host past the background: no calls offline.
                        (inner.visible && wanted == Target::OfflineGroup)
                            || ((inner.visible || inner.call)
                                && matches!(wanted, Target::Embedded | Target::EmbeddedGroup))
                    };
                    if !keep {
                        standalone::stop();
                    }
                }
                Job::Summary => write_summary(client),
                Job::Move => {
                    // Checked again at the tap: an older Ratspeak Core never gets the profile.
                    if client.core_older() {
                        client.inner().phase = MovePhase::Idle;
                        refresh(None);
                        continue;
                    }
                    let outcome = client
                        .network_root()
                        .ok_or_else(not_serving)
                        .and_then(|root| standalone::move_into(&client.private, &root));
                    let staged = matches!(outcome, Ok(true));
                    client.inner().phase = match outcome {
                        Ok(_) => MovePhase::Idle,
                        Err(error) => {
                            tracing::warn!(reason = "move_failed", kind = ?error.kind(), "the move stopped");
                            move_failure(&error)
                        }
                    };
                    refresh(None);
                    if staged {
                        open_network_app_now(&client.app);
                    }
                }
                Job::Release => {
                    if let Some(root) = client
                        .network_root()
                        .filter(|root| standalone::received(root))
                    {
                        match standalone::release(&client.private, &root) {
                            Ok(()) => tracing::info!(
                                "the move finished; Ratspeak is Ratspeak Core's client"
                            ),
                            Err(error) => {
                                tracing::warn!(reason = "release_failed", kind = ?error.kind(), "Ratspeak's copy stays for now")
                            }
                        }
                    }
                    refresh(None);
                    write_summary(client);
                }
            }
        }
    }

    /// `ratspeak-state.json`: what Ratspeak Core's first run reads to offer
    /// bringing Ratspeak's identities instead of making a new one.
    fn write_summary(client: &Client) {
        let Some(group) = client.group.as_ref() else {
            return;
        };
        let has_profile = crate::profile::has_identity(&client.private);
        let summary = has_profile
            .then(|| standalone::summary(&client.private).ok())
            .flatten()
            .unwrap_or_default();
        let state = ios_group::MessengerState {
            version: client.version.to_owned(),
            has_profile,
            schema: summary.schema,
            identities: summary
                .identities
                .iter()
                .map(|identity| ios_group::MessengerIdentity {
                    name: identity.name.clone(),
                    address: identity.lxmf_address.clone(),
                    messages: identity.messages,
                    contacts: identity.contacts,
                    in_use: identity.in_use,
                })
                .collect(),
        };
        if let Err(error) = group.write_messenger_state(&state) {
            tracing::warn!(reason = "summary_failed", kind = ?error.kind(), "Ratspeak Core won't see this profile's summary");
        }
    }

    /// Ratspeak Core opened `ratspeak://move` with its grant; the next decision
    /// that offers the Move starts it. Without the grant the Move waits for its tap.
    pub(crate) fn enqueue(opened: &[crate::ios_alerts::link_grant::Opened]) {
        if starts_move(opened) {
            MOVE_REQUESTED.store(true, Ordering::Release);
            refresh(None);
        }
    }

    /// Decide again: `installed` when the main thread could ask, else the last answer.
    pub(crate) fn refresh(installed: Option<bool>) {
        let Some(client) = client() else { return };
        let installed = installed.map(|on| on && client.group.is_some());
        let mut inner = client.inner();
        if let Some(installed) = installed {
            inner.installed = installed;
        }
        let facts = client.facts(inner.installed, inner.decision == Decision::Offline);
        if facts.installed && !facts.network_seen {
            let _ = preferences::write(&client.app, NETWORK_SEEN, true.into());
        }
        // Ratspeak Core is back and takes its data again; a later deletion asks anew.
        if facts.installed && facts.fallback {
            let _ = preferences::write(&client.app, FALLBACK_CHOSEN, false.into());
        }
        let decision = decide(&facts);
        let requested = decision == Decision::Offer
            && inner.phase == MovePhase::Idle
            && MOVE_REQUESTED.swap(false, Ordering::AcqRel);
        if requested {
            inner.phase = MovePhase::Moving;
        }
        let changed = decision != inner.decision;
        inner.decision = decision;
        let moving = inner.phase == MovePhase::Moving;
        let next = target(decision, moving);
        let previous = TARGET.swap(
            match next {
                Target::None => TARGET_NONE,
                Target::Embedded => TARGET_EMBEDDED,
                Target::EmbeddedGroup => TARGET_EMBEDDED_GROUP,
                Target::OfflineGroup => TARGET_OFFLINE_GROUP,
                Target::Group => TARGET_GROUP,
            },
            Ordering::AcqRel,
        );
        let job = match decision {
            Decision::Release => Some(Job::Release),
            // A failed resume waits for Try again.
            Decision::Resume if inner.phase == MovePhase::Idle => {
                inner.phase = MovePhase::Moving;
                Some(Job::Move)
            }
            // `ratspeak://move`, as the Move's tap.
            _ if requested => Some(Job::Move),
            _ if matches!(
                next,
                Target::Embedded | Target::EmbeddedGroup | Target::OfflineGroup
            ) =>
            {
                Some(Job::Start)
            }
            _ => Some(Job::Stop),
        };
        let state = state_json(decision, &inner.phase, inner.installed);
        let offered = offers_offline(&facts);
        let off = facts.core_off;
        let announce = state != inner.sent;
        if announce {
            inner.sent = state.clone();
        }
        drop(inner);
        if let Some(job) = job {
            let _ = client.jobs.send(job);
        }
        if let Some(shell) = client.app.try_state::<Shell>() {
            crate::core_off::publish(&shell, offered, off, crate::core_off::Action::OpenCore);
        }
        if changed || previous != TARGET.load(Ordering::Acquire) {
            if let Some(shell) = client.app.try_state::<Shell>() {
                shell.set_blocked(blocked(client));
                shell.link.reconnect_now();
            }
        }
        if announce {
            let _ = client.app.emit(STATE_EVENT, state);
        }
    }

    /// Why no host serves now, in the gate's words.
    fn blocked(client: &Client) -> Option<ratspeak_shell::Blocked> {
        let (decision, installed) = {
            let inner = client.inner();
            (inner.decision, inner.installed)
        };
        match decision {
            Decision::Client => {
                let group = client.group.as_ref();
                let published = group
                    .map_or(ios_group::Published::Missing, GroupPaths::published)
                    .unanswered(client.refused_for());
                let profile = group.is_some_and(GroupPaths::has_profile);
                ios_group::client_blocked(installed, &published, profile)
            }
            Decision::Standalone { chosen: true, .. }
            | Decision::Offer
            | Decision::CoreOlder
            | Decision::Fallback => standalone::blocked(),
            Decision::Offline => standalone::offline_blocked(),
            _ => None,
        }
    }

    /// While unattached the gate follows the tunnel or Ratspeak's own host,
    /// and a staged move waits for its receipt.
    async fn watch() {
        loop {
            tokio::time::sleep(WATCH).await;
            let Some(client) = client() else { continue };
            let decision = client.inner().decision;
            let state = client
                .app
                .try_state::<Shell>()
                .map(|shell| shell.link.state());
            // A full host serves: Ratspeak Core is on, so being off asks again.
            if state.as_ref().is_some_and(crate::core_off::clears_choice)
                && client.preference(crate::core_off::CONTINUE)
            {
                let _ = preferences::write(&client.app, crate::core_off::CONTINUE, false.into());
            }
            // The gate's line, and the tunnel's start taking the profile back.
            if matches!(
                decision,
                Decision::Waiting | Decision::Release | Decision::Offline | Decision::Client
            ) {
                refresh(None);
            }
            if let Some(shell) = client.app.try_state::<Shell>() {
                if !shell.link.state().is_attached() {
                    let blocked = blocked(client);
                    shell.set_blocked(blocked);
                    let locked = blocked == Some(ratspeak_shell::Blocked::KeyLost)
                        && shell.link.is_visible();
                    if let Some(root) = locked.then(own_root).flatten() {
                        if ratspeak_shell::recovery::key_arrived(&root).await {
                            let _ = client.jobs.send(Job::Start);
                        }
                    }
                }
            }
        }
    }

    pub(crate) fn state() -> serde_json::Value {
        client().map_or(serde_json::Value::Null, |client| {
            client.inner().sent.clone()
        })
    }

    /// A call keeps Ratspeak's own host running while it lasts.
    pub(crate) fn set_call(active: bool) {
        let Some(client) = client() else { return };
        let hold = active
            .then(|| {
                client
                    .app
                    .try_state::<Shell>()
                    .map(|shell| shell.link.hold())
            })
            .flatten();
        {
            let mut inner = client.inner();
            inner.call = active;
            if !active {
                inner.call_hold = None;
            } else if inner.call_hold.is_none() {
                inner.call_hold = hold;
            }
        }
        if !active {
            let _ = client.jobs.send(Job::Stop);
        }
    }

    /// Whether this window talks to Ratspeak Core's host now.
    pub(crate) fn is_client() -> bool {
        client().is_some_and(|client| client.inner().decision == Decision::Client)
    }

    /// The shell reports the window hidden only once the app is in the
    /// background (a prompt or Control Center keeps it seen): Ratspeak's own
    /// host stops then, since it runs only while Ratspeak is open, and starts
    /// again on the return. Runs on the main thread.
    fn set_visible(visible: bool) {
        let Some(client) = client() else { return };
        client.inner().visible = visible;
        if !visible && TARGET.load(Ordering::Acquire) == TARGET_OFFLINE_GROUP {
            // No lock may outlive the background: the stop finishes before iOS suspends.
            in_background_task(standalone::stop_offline);
            return;
        }
        if visible {
            refresh(Some(
                client.group.is_some() && can_open(ios_group::NETWORK_APP_URL),
            ));
        } else {
            let _ = client.jobs.send(Job::Stop);
        }
    }

    /// Ratspeak Core's tunnel is starting its host: give the profile back now
    /// and become its client. Runs on the main thread.
    fn tunnel_yield() {
        *lock(&YIELDED) = Some(std::time::Instant::now());
        if TARGET.load(Ordering::Acquire) == TARGET_OFFLINE_GROUP {
            standalone::stop_offline();
        }
        refresh(None);
    }

    fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
        mutex.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// `work` inside `beginBackgroundTask`, so iOS lets it finish first.
    fn in_background_task(work: impl FnOnce()) {
        let application = AnyClass::get(c"UIApplication").and_then(|class| {
            // SAFETY: `sharedApplication` takes nothing; called on the main thread.
            let application: Option<Retained<AnyObject>> =
                unsafe { msg_send![class, sharedApplication] };
            application
        });
        let task: usize = application.as_ref().map_or(0, |application| {
            let none: Option<&block2::Block<dyn Fn()>> = None;
            // SAFETY: the expiration handler is nullable; returns a task identifier.
            unsafe { msg_send![&**application, beginBackgroundTaskWithExpirationHandler: none] }
        });
        work();
        if let Some(application) = application.filter(|_| task != 0) {
            // SAFETY: ends the task begun above with its identifier.
            let () = unsafe { msg_send![&*application, endBackgroundTask: task] };
        }
    }

    /// Listen for the tunnel's yield (a Darwin notification, delivered on
    /// the main thread's run loop).
    fn observe_yield() {
        use std::ffi::c_void;
        #[link(name = "CoreFoundation", kind = "framework")]
        unsafe extern "C" {
            fn CFNotificationCenterGetDarwinNotifyCenter() -> *const c_void;
            fn CFNotificationCenterAddObserver(
                center: *const c_void,
                observer: *const c_void,
                callback: extern "C" fn(
                    *const c_void,
                    *mut c_void,
                    *const c_void,
                    *const c_void,
                    *const c_void,
                ),
                name: *const c_void,
                object: *const c_void,
                behavior: isize,
            );
            fn CFStringCreateWithCString(
                allocator: *const c_void,
                text: *const std::ffi::c_char,
                encoding: u32,
            ) -> *const c_void;
        }
        extern "C" fn heard(
            _: *const c_void,
            _: *mut c_void,
            _: *const c_void,
            _: *const c_void,
            _: *const c_void,
        ) {
            tunnel_yield();
        }
        const UTF8: u32 = 0x0800_0100;
        static OBSERVER: u8 = 0;
        // SAFETY: the name is a valid C string, kept for the process's life
        // with the observer; the Darwin center ignores the object and behavior.
        unsafe {
            let name =
                CFStringCreateWithCString(std::ptr::null(), YIELD_NOTIFICATION.as_ptr(), UTF8);
            if name.is_null() {
                return;
            }
            CFNotificationCenterAddObserver(
                CFNotificationCenterGetDarwinNotifyCenter(),
                std::ptr::addr_of!(OBSERVER).cast(),
                heard,
                name,
                std::ptr::null(),
                4,
            );
        }
    }

    /// Continue anyway and the banner's action, for `core_off`.
    pub(crate) mod core_off {
        use ratspeak_shell::ShellError;
        use tauri::AppHandle;

        pub(crate) async fn continue_offline(_app: &AppHandle) -> Result<(), ShellError> {
            super::refresh(None);
            Ok(())
        }

        /// Only Ratspeak Core starts its VPN.
        pub(crate) async fn turn_on(app: &AppHandle) -> Result<(), ShellError> {
            super::open_network_app_now(app);
            Ok(())
        }
    }

    pub(crate) fn memory_warning() {
        standalone::memory_pressure();
    }

    fn open_network_app_now(app: &AppHandle) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if crate::open_platform_url(app, ios_group::NETWORK_APP_URL.to_owned())
                .await
                .is_err()
            {
                tracing::warn!(reason = "open_failed", "could not open Ratspeak Core");
            }
        });
    }

    /// `canOpenURL`, on the main thread (UIApplication is main-thread only).
    fn can_open(url: &str) -> bool {
        let (Some(url_class), Some(application_class)) =
            (AnyClass::get(c"NSURL"), AnyClass::get(c"UIApplication"))
        else {
            return false;
        };
        let Some(string_class) = AnyClass::get(c"NSString") else {
            return false;
        };
        let Ok(text) = std::ffi::CString::new(url) else {
            return false;
        };
        autoreleasepool(|_| {
            // SAFETY: `stringWithUTF8String:` copies a NUL-terminated UTF-8 string;
            // `URLWithString:` takes an NSString and returns an NSURL or nil;
            // `sharedApplication` takes nothing; `canOpenURL:` takes an NSURL, returns BOOL.
            let string: Option<Retained<AnyObject>> =
                unsafe { msg_send![string_class, stringWithUTF8String: text.as_ptr()] };
            let Some(string) = string else { return false };
            let url: Option<Retained<AnyObject>> =
                unsafe { msg_send![url_class, URLWithString: &*string] };
            let application: Option<Retained<AnyObject>> =
                unsafe { msg_send![application_class, sharedApplication] };
            match (url, application) {
                (Some(url), Some(application)) => unsafe {
                    msg_send![&*application, canOpenURL: &*url]
                },
                _ => false,
            }
        })
    }

    #[tauri::command]
    pub(crate) fn ios_client_state() -> serde_json::Value {
        state()
    }

    /// The get screen's warning: "Use without it".
    #[tauri::command]
    pub(crate) fn ios_choose_standalone(
        app: AppHandle,
    ) -> Result<serde_json::Value, ratspeak_shell::ShellError> {
        preferences::write(&app, STANDALONE_CHOSEN, true.into())?;
        refresh(None);
        Ok(state())
    }

    /// i-removed's "Use Ratspeak on its own": Ratspeak's own host on the data
    /// Ratspeak Core left, until it is reinstalled.
    #[tauri::command]
    pub(crate) fn ios_use_on_its_own(
        app: AppHandle,
    ) -> Result<serde_json::Value, ratspeak_shell::ShellError> {
        preferences::write(&app, FALLBACK_CHOSEN, true.into())?;
        refresh(None);
        Ok(state())
    }

    /// Try again after Ratspeak's own host could not start (its one-time update).
    #[tauri::command]
    pub(crate) fn ios_standalone_retry() -> serde_json::Value {
        if let Some(client) = client() {
            let _ = client.jobs.send(Job::Start);
        }
        state()
    }

    /// Open Ratspeak's own encrypted data, whose key this iPhone lost, with a
    /// recovery phrase or an exported identity, then start its host.
    #[tauri::command]
    pub(crate) async fn host_recover(
        secret: Secret,
        pin: Option<Secret>,
    ) -> Result<serde_json::Value, ratspeak_shell::ShellError> {
        let root = own_root().ok_or_else(|| ratspeak_shell::recovery::refused("busy"))?;
        ratspeak_shell::recovery::recover(&root, secret, pin).await?;
        Ok(ios_standalone_retry())
    }

    /// Open Ratspeak's own data with its passcode, the first time since the
    /// iPhone started, then start its host.
    #[tauri::command]
    pub(crate) async fn host_unlock(
        passcode: Secret,
    ) -> Result<serde_json::Value, ratspeak_shell::ShellError> {
        let root = own_root().ok_or_else(|| ratspeak_shell::recovery::refused("busy"))?;
        ratspeak_shell::recovery::unlock(&root, passcode).await?;
        Ok(ios_standalone_retry())
    }

    /// Delete Ratspeak's own encrypted data, which nothing here opens, and
    /// begin again.
    #[tauri::command]
    pub(crate) async fn host_start_over() -> Result<serde_json::Value, ratspeak_shell::ShellError> {
        let root = own_root().ok_or_else(|| ratspeak_shell::recovery::refused("busy"))?;
        ratspeak_shell::recovery::start_over(&root).await?;
        Ok(ios_standalone_retry())
    }

    /// The profile Ratspeak's own host serves, while it is the one to.
    fn own_root() -> Option<PathBuf> {
        let client = client()?;
        let decision = client.inner().decision;
        match target(decision, false) {
            Target::Embedded => Some(client.private.clone()),
            Target::EmbeddedGroup => client.network_root(),
            _ => None,
        }
    }

    /// What this Ratspeak holds, for the skip's sheet: identities in use
    /// first, the connections its own host pauses and those it keeps.
    #[tauri::command]
    pub(crate) async fn ios_profile_summary() -> serde_json::Value {
        let Some(client) = client() else {
            return serde_json::Value::Null;
        };
        let private = client.private.clone();
        tauri::async_runtime::spawn_blocking(move || standalone::summary(&private).ok())
            .await
            .ok()
            .flatten()
            .map_or(serde_json::Value::Null, |summary| {
                serde_json::json!({
                    "identities": summary.identities.iter().map(|identity| serde_json::json!({
                        "name": identity.name,
                        "in_use": identity.in_use,
                    })).collect::<Vec<_>>(),
                    "paused": summary.paused.iter().map(|(kind, name)| serde_json::json!({
                        "kind": kind,
                        "name": name,
                    })).collect::<Vec<_>>(),
                    "staying": summary.staying,
                })
            })
    }

    /// Move to Ratspeak Core, or Try again after a failure.
    #[tauri::command]
    pub(crate) fn ios_move_start() -> serde_json::Value {
        let Some(client) = client() else {
            return state();
        };
        {
            let mut inner = client.inner();
            let ready = matches!(inner.decision, Decision::Offer | Decision::Resume)
                && inner.phase != MovePhase::Moving;
            if !ready {
                drop(inner);
                return state();
            }
            inner.phase = MovePhase::Moving;
        }
        refresh(None);
        let _ = client.jobs.send(Job::Move);
        state()
    }

    /// Opens Ratspeak Core; it can only be opened, never started from here.
    #[tauri::command]
    pub(crate) async fn open_network_app(app: AppHandle) -> Result<(), String> {
        crate::open_platform_url(app, ios_group::NETWORK_APP_URL.to_owned()).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts() -> Facts {
        Facts::default()
    }

    #[test]
    fn each_launch_finds_its_mode_from_what_is_on_disk() {
        use Decision::*;
        let standalone = |chosen, existing| Standalone { chosen, existing };
        #[rustfmt::skip]
        let rows: [(&str, Facts, Decision); 24] = [
            ("new install", facts(), standalone(false, false)),
            ("v1.1.1 user updates", Facts { private_identity: true, ..facts() }, standalone(false, true)),
            ("chose standalone", Facts { chosen: true, ..facts() }, standalone(true, false)),
            ("standalone with an identity", Facts { chosen: true, private_identity: true, ..facts() }, standalone(true, true)),
            ("installed, nothing here", Facts { installed: true, ..facts() }, Client),
            ("installed, an identity here", Facts { installed: true, private_identity: true, chosen: true, ..facts() }, Offer),
            ("removed, its profile stays", Facts { group_profile: true, ..facts() }, Client),
            ("removed after it was here", Facts { network_seen: true, chosen: true, ..facts() }, Client),
            ("removed before the move", Facts { network_seen: true, chosen: true, private_identity: true, ..facts() }, standalone(true, true)),
            ("removed before the move, not chosen", Facts { network_seen: true, private_identity: true, ..facts() }, standalone(false, true)),
            ("removed, both have a profile", Facts { network_seen: true, chosen: true, private_identity: true, group_profile: true, ..facts() }, Client),
            ("staging interrupted", Facts { installed: true, staging: Staging::Partial, ..facts() }, Resume),
            ("staging interrupted, identity left", Facts { installed: true, private_identity: true, staging: Staging::Partial, ..facts() }, Resume),
            ("staged", Facts { installed: true, staging: Staging::Complete, ..facts() }, Waiting),
            ("staged, then removed", Facts { staging: Staging::Complete, ..facts() }, Waiting),
            ("received", Facts { installed: true, received: true, staging: Staging::None, ..facts() }, Release),
            ("received, files left behind", Facts { installed: true, received: true, private_identity: true, ..facts() }, Release),
            // An older Ratspeak Core is told before anything is staged, and Ratspeak keeps working.
            ("installed but older", Facts { installed: true, private_identity: true, core_older: true, ..facts() }, CoreOlder),
            ("staged, then refused", Facts { installed: true, staging: Staging::Complete, refused: true, ..facts() }, Refused),
            ("interrupted, older now", Facts { installed: true, private_identity: true, core_older: true, staging: Staging::Partial, ..facts() }, Resume),
            // Deleted, its data in the group; on its own only when asked, and never once it is back.
            ("removed, on its own", Facts { group_profile: true, fallback: true, network_seen: true, ..facts() }, Fallback),
            ("removed, not chosen", Facts { group_profile: true, network_seen: true, ..facts() }, Client),
            ("back after on its own", Facts { installed: true, group_profile: true, fallback: true, ..facts() }, Client),
            ("on its own, no data left", Facts { fallback: true, network_seen: true, ..facts() }, Client),
        ];
        for (name, facts, expected) in rows {
            assert_eq!(decide(&facts), expected, "{name}");
        }
    }

    #[test]
    fn the_connector_follows_the_mode_and_the_tap_stops_the_standalone_host() {
        use Decision::*;
        assert_eq!(target(Client, false), Target::Group);
        assert_eq!(
            target(
                Standalone {
                    chosen: true,
                    existing: false
                },
                false
            ),
            Target::Embedded
        );
        assert_eq!(
            target(
                Standalone {
                    chosen: false,
                    existing: true
                },
                false
            ),
            Target::None
        );
        assert_eq!(target(Offer, false), Target::Embedded);
        assert_eq!(target(Offer, true), Target::None);
        assert_eq!(target(CoreOlder, false), Target::Embedded);
        assert_eq!(target(Fallback, false), Target::EmbeddedGroup);
        for decision in [Resume, Waiting, Release, Refused] {
            assert_eq!(target(decision, false), Target::None, "{decision:?}");
        }
    }

    #[test]
    fn continue_anyway_serves_the_group_while_core_is_off() {
        use crate::core_off::Off;
        use Decision::*;
        let off = Facts {
            installed: true,
            group_profile: true,
            network_seen: true,
            offline_possible: true,
            core_off: Some(Off::Stopped),
            ..facts()
        };
        #[rustfmt::skip]
        let rows: [(&str, Facts, bool, Decision); 9] = [
            ("off, not chosen: the gate offers it", off, true, Client),
            ("off, chosen", Facts { offline_chosen: true, ..off }, true, Offline),
            ("another VPN, chosen", Facts { offline_chosen: true, core_off: Some(Off::VpnTaken), ..off }, true, Offline),
            ("failed, chosen", Facts { offline_chosen: true, core_off: Some(Off::Failed), ..off }, true, Offline),
            ("schema differs: hidden", Facts { offline_chosen: true, offline_possible: false, ..off }, false, Client),
            ("the tunnel is coming", Facts { offline_chosen: true, tunnel_up: true, ..off }, false, Client),
            ("not a gate the line follows", Facts { offline_chosen: true, core_off: None, ..off }, false, Client),
            ("Core deleted", Facts { offline_chosen: true, installed: false, ..off }, false, Client),
            ("a move waits first", Facts { offline_chosen: true, private_identity: true, ..off }, true, Offer),
        ];
        for (name, facts, offered, expected) in rows {
            assert_eq!(offers_offline(&facts), offered, "{name}");
            assert_eq!(decide(&facts), expected, "{name}");
        }
        assert_eq!(target(Offline, false), Target::OfflineGroup);
        assert_eq!(target(Offline, true), Target::None);
        assert_eq!(
            state_json(Offline, &MovePhase::Idle, true)["mode"],
            "client"
        );
    }

    #[test]
    fn only_ratspeak_move_starts_the_move() {
        assert!(is_move_link("ratspeak://move"));
        assert!(is_move_link("ratspeak://move/"));
        for other in [
            "ratspeak://move?x=1",
            "ratspeak://move#now",
            "ratspeak://open?kind=messages",
            "ratspeak-core://move",
            "https://move",
            "ratspeak://moves",
        ] {
            assert!(!is_move_link(other), "{other}");
        }
        use crate::ios_alerts::link_grant::Opened;
        let opened = |link: &str, granted| Opened {
            url: url::Url::parse(link).unwrap(),
            granted,
        };
        assert!(starts_move(&[opened("ratspeak://move", true)]));
        assert!(
            !starts_move(&[opened("ratspeak://move", false)]),
            "any other app's"
        );
        assert!(!starts_move(&[opened(
            "ratspeak://open?kind=messages",
            true
        )]));
    }

    #[test]
    fn the_page_reads_the_mode_and_the_moves_phase() {
        use serde_json::json;
        let idle = MovePhase::Idle;
        assert_eq!(
            state_json(
                Decision::Standalone {
                    chosen: false,
                    existing: true
                },
                &idle,
                false
            ),
            json!({ "installed": false, "mode": "standalone", "standalone": { "chosen": false, "existing": true }, "move": null })
        );
        assert_eq!(
            state_json(Decision::Client, &idle, true),
            json!({ "installed": true, "mode": "client", "standalone": null, "move": null })
        );
        assert_eq!(
            state_json(Decision::Offer, &idle, true)["move"],
            json!({ "phase": "offer" })
        );
        assert_eq!(
            state_json(Decision::Offer, &MovePhase::Moving, true)["move"],
            json!({ "phase": "moving" })
        );
        assert_eq!(
            state_json(Decision::Resume, &idle, true)["move"],
            json!({ "phase": "moving" })
        );
        assert_eq!(
            state_json(Decision::Waiting, &idle, false)["move"],
            json!({ "phase": "waiting" })
        );
        assert_eq!(
            state_json(Decision::Release, &idle, true)["mode"],
            json!("move")
        );
        assert_eq!(
            state_json(Decision::CoreOlder, &idle, true)["move"],
            json!({ "phase": "core_older" })
        );
        assert_eq!(
            state_json(Decision::Refused, &idle, true)["move"],
            json!({ "phase": "refused" })
        );
        let fallback = state_json(Decision::Fallback, &idle, false);
        assert_eq!(fallback["mode"], json!("standalone"));
        assert_eq!(fallback["standalone"]["fallback"], json!(true));
        assert_eq!(fallback["standalone"]["chosen"], json!(true));
        let full = std::io::Error::from(std::io::ErrorKind::StorageFull);
        assert_eq!(
            state_json(Decision::Offer, &move_failure(&full), true)["move"]["reason"],
            json!("no_space")
        );
        let busy = std::io::Error::from(std::io::ErrorKind::ResourceBusy);
        let failed = state_json(Decision::Offer, &move_failure(&busy), true);
        assert_eq!(failed["move"]["phase"], json!("failed"));
        assert_eq!(failed["move"]["reason"], json!("other"));
        assert!(failed["move"]["detail"]
            .as_str()
            .unwrap()
            .starts_with("ResourceBusy"));
    }
}
