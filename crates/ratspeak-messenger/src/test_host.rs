//! A stand-in host for tests: it says hello, answers every call with the
//! handler's reply and records what was called.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use ratspeak_ipc::transport::{FrameReader, Listener, write_frame};
use ratspeak_ipc::{
    API_VERSION, ClientMessage, Frame, HostMessage, IdentityState, MAX_FRAME_LEN, PROTOCOL,
};
use ratspeak_ipc_client::{ClientKind, Endpoint, HostLink, HostState, LinkEvent};
use serde_json::{Value, json};
use tokio::sync::mpsc;

pub(crate) enum Reply {
    Json(Value),
    Bytes(Vec<u8>),
}

type Calls = Arc<Mutex<Vec<(String, Value)>>>;

pub(crate) struct TestHost {
    pub link: HostLink,
    calls: Calls,
    _events: mpsc::Receiver<LinkEvent>,
    _profile: tempfile::TempDir,
}

impl TestHost {
    pub async fn start(handler: impl Fn(&str, &Value) -> Reply + Send + 'static) -> Self {
        let profile = tempfile::tempdir().unwrap();
        let endpoint = Endpoint::for_data_root(profile.path());
        let listener = Listener::bind(&endpoint).await.expect("bind test host");
        let calls = Calls::default();
        tokio::spawn(serve(listener, handler, Arc::clone(&calls)));
        let (link, events) = HostLink::start(endpoint, ClientKind::Messenger, "test");
        let mut state = link.subscribe_state();
        tokio::time::timeout(
            Duration::from_secs(10),
            state.wait_for(|state| matches!(state, HostState::Ready { .. })),
        )
        .await
        .expect("link becomes ready")
        .expect("link lives");
        Self {
            link,
            calls,
            _events: events,
            _profile: profile,
        }
    }

    pub fn calls(&self) -> Vec<(String, Value)> {
        self.calls.lock().unwrap().clone()
    }
}

async fn serve(mut listener: Listener, handler: impl Fn(&str, &Value) -> Reply, calls: Calls) {
    let connection = listener.accept().await.expect("client connects");
    let mut frames = FrameReader::new(connection.reader, MAX_FRAME_LEN);
    let mut writer = connection.writer;
    frames.next().await.expect("hello");
    let welcome = HostMessage::Welcome {
        protocol: PROTOCOL,
        api: Some(API_VERSION),
        host_version: "test".into(),
        epoch: "epoch".into(),
        igen: 0,
        rgen: 0,
        identity: IdentityState {
            locked: false,
            active: None,
        },
    };
    write_frame(
        &mut writer,
        &Frame::message(&welcome).unwrap(),
        MAX_FRAME_LEN,
    )
    .await
    .unwrap();
    while let Ok(Some(frame)) = frames.next().await {
        let Ok(ClientMessage::Call {
            id, name, payload, ..
        }) = frame.parse()
        else {
            continue;
        };
        // The link reads what the host is doing; a real host answers that itself.
        if name == "host_info" {
            let info =
                json!({ "identity": { "locked": false }, "stage": "ready", "switching": false });
            let frame = Frame::message(&HostMessage::ok(id, info)).unwrap();
            write_frame(&mut writer, &frame, MAX_FRAME_LEN)
                .await
                .unwrap();
            continue;
        }
        let reply = match handler(&name, &payload) {
            Reply::Json(value) => Frame::message(&HostMessage::ok(id, value)).unwrap(),
            Reply::Bytes(data) => Frame::Binary { id, data },
        };
        calls.lock().unwrap().push((name, payload));
        write_frame(&mut writer, &reply, MAX_FRAME_LEN)
            .await
            .unwrap();
    }
}
