//! The messenger's established types over the canonical shared parser.

use serde::{Deserialize, Serialize};

pub const FORMAT: &str = ratspeak_common::channel_share::FORMAT;

#[derive(Debug, Clone, Deserialize)]
pub struct ChannelShareArgs {
    pub hub_destination_hash: String,
    #[serde(default)]
    pub room: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChannelShareTarget {
    pub format: &'static str,
    pub payload: String,
    pub hub_destination_hash: String,
    pub room: Option<String>,
}

fn from_shared(target: ratspeak_common::channel_share::ChannelShareTarget) -> ChannelShareTarget {
    ChannelShareTarget {
        format: target.format,
        payload: target.payload,
        hub_destination_hash: target.hub_destination_hash,
        room: target.room,
    }
}

/// The canonical link for a hub, and optionally one of its rooms.
pub fn build(hub_destination_hash: &str, room: Option<&str>) -> Result<ChannelShareTarget, String> {
    ratspeak_common::channel_share::build(hub_destination_hash, room).map(from_shared)
}

/// The target when `payload` is exactly a canonical link; anything else is refused.
pub fn parse(payload: &str) -> Result<ChannelShareTarget, String> {
    ratspeak_common::channel_share::parse(payload).map(from_shared)
}
