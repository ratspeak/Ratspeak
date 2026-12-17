//! The messenger's core, apart from window glue. It reaches the Ratspeak
//! Network host only through the typed contract in [`ratspeak_api`], so a
//! command line, an agent or a test can drive messaging as the app does.

pub mod alerts;
pub mod channel_share;
pub mod files;
mod messenger;

/// Paper links as the host reads them.
pub use ratspeak_common::paper;

pub use messenger::Messenger;
pub use ratspeak_api as api;

#[cfg(test)]
pub(crate) mod test_host;
