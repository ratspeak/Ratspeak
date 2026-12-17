//! Channel share links are the messenger's: built and previewed here, never in
//! the host, which checks the hub and room again when a channel is joined.

use ratspeak_messenger::channel_share::{self, ChannelShareArgs, ChannelShareTarget};
use ratspeak_shell::ShellError;

#[tauri::command]
pub(crate) fn api_channel_share(args: ChannelShareArgs) -> Result<ChannelShareTarget, ShellError> {
    channel_share::build(&args.hub_destination_hash, args.room.as_deref()).map_err(bad_request)
}

#[tauri::command]
pub(crate) fn api_preview_channel_share(payload: String) -> Result<ChannelShareTarget, ShellError> {
    channel_share::parse(&payload).map_err(bad_request)
}

fn bad_request(message: String) -> ShellError {
    ShellError::new("bad_request", message)
}
