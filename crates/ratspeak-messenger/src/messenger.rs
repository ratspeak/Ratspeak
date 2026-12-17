//! Messaging over a live link to the Ratspeak Core host.

use ratspeak_api::messaging::{
    CancelLxmfMessageArgs, CancelMessage, Conversation, ConversationMuted, ConversationRemoved,
    ConversationSummary, DeleteConversation, GetConversation, GetMessageLimits, HideConversation,
    ListConversations, ListMutedConversations, MarkRead, Message, MessageLimits, SearchMessages,
    SendLxmfArgs, SendMessage, SendOutcome, SendReaction, SendReactionArgs, SendReply,
    SendReplyArgs, SetConversationMuted, UnreadTotal,
};
use ratspeak_ipc_client::{ErrorBody, HostLink};

/// The messenger's operations, typed by the host contract.
#[derive(Clone)]
pub struct Messenger {
    link: HostLink,
}

impl Messenger {
    pub fn new(link: HostLink) -> Self {
        Self { link }
    }

    pub fn link(&self) -> &HostLink {
        &self.link
    }

    /// Every conversation of the active identity, newest first.
    pub async fn conversations(&self) -> Result<Vec<ConversationSummary>, ErrorBody> {
        self.link.invoke(&ListConversations {}).await
    }

    /// One conversation's messages; `peer` is its LXMF destination hash and
    /// `thread` `None` is Main.
    pub async fn conversation(
        &self,
        peer: &str,
        thread: Option<&str>,
    ) -> Result<Conversation, ErrorBody> {
        self.link
            .invoke(&GetConversation {
                hash: peer.to_owned(),
                thread: thread.map(str::to_owned),
            })
            .await
    }

    /// Plain text with the default delivery method.
    pub async fn send_text(&self, peer: &str, text: &str) -> Result<SendOutcome, ErrorBody> {
        self.send(SendLxmfArgs {
            dest_hash: peer.to_owned(),
            content: text.to_owned(),
            title: None,
            delivery_method: None,
            client_msg_id: None,
            identity_hash: None,
            renderer: None,
            thread: None,
        })
        .await
    }

    pub async fn send(&self, args: SendLxmfArgs) -> Result<SendOutcome, ErrorBody> {
        self.link.invoke(&SendMessage { args }).await
    }

    pub async fn reply(&self, args: SendReplyArgs) -> Result<SendOutcome, ErrorBody> {
        self.link.invoke(&SendReply { args }).await
    }

    pub async fn react(&self, args: SendReactionArgs) -> Result<(), ErrorBody> {
        self.link.invoke(&SendReaction { args }).await
    }

    /// Withdraw a message that has not been delivered yet.
    pub async fn cancel(&self, msg_id: &str) -> Result<SendOutcome, ErrorBody> {
        self.link
            .invoke(&CancelMessage {
                args: CancelLxmfMessageArgs {
                    msg_id: msg_id.to_owned(),
                },
            })
            .await
    }

    /// Wake the oldest waiting message in this message's recipient queue.
    pub async fn try_waiting_now(
        &self,
        msg_id: &str,
    ) -> Result<ratspeak_api::messaging::MessageAction, ErrorBody> {
        use ratspeak_api::messaging::{MessageIdArgs, TryWaitingNow};
        self.link
            .invoke(&TryWaitingNow {
                args: MessageIdArgs {
                    msg_id: msg_id.to_owned(),
                },
            })
            .await
    }

    /// Retry the original stored message, including its attachments.
    pub async fn retry(
        &self,
        msg_id: &str,
        method: Option<String>,
    ) -> Result<ratspeak_api::messaging::MessageAction, ErrorBody> {
        use ratspeak_api::messaging::{RetryLxmfMessageArgs, RetryMessage};
        self.link
            .invoke(&RetryMessage {
                args: RetryLxmfMessageArgs {
                    msg_id: msg_id.to_owned(),
                    delivery_method: method,
                },
            })
            .await
    }

    pub async fn mark_read(
        &self,
        peer: &str,
        thread: Option<&str>,
    ) -> Result<UnreadTotal, ErrorBody> {
        self.link
            .invoke(&MarkRead {
                hash: peer.to_owned(),
                thread: thread.map(str::to_owned),
            })
            .await
    }

    /// Every conversation with `peer`, or only `thread`.
    pub async fn delete_conversation(
        &self,
        peer: &str,
        thread: Option<&str>,
    ) -> Result<ConversationRemoved, ErrorBody> {
        self.link
            .invoke(&DeleteConversation {
                hash: peer.to_owned(),
                thread: thread.map(str::to_owned),
            })
            .await
    }

    pub async fn hide_conversation(&self, peer: &str) -> Result<ConversationRemoved, ErrorBody> {
        self.link
            .invoke(&HideConversation {
                hash: peer.to_owned(),
            })
            .await
    }

    /// A muted conversation's messages still arrive, without alerts, and stay
    /// out of the unread total.
    pub async fn set_muted(&self, peer: &str, muted: bool) -> Result<ConversationMuted, ErrorBody> {
        self.link
            .invoke(&SetConversationMuted {
                hash: peer.to_owned(),
                muted,
            })
            .await
    }

    /// The active identity's muted conversations, by peer.
    pub async fn muted(&self) -> Result<Vec<String>, ErrorBody> {
        Ok(self.link.invoke(&ListMutedConversations {}).await?.hashes)
    }

    pub async fn search(&self, query: &str) -> Result<Vec<Message>, ErrorBody> {
        self.link
            .invoke(&SearchMessages {
                q: Some(query.to_owned()),
            })
            .await
    }

    /// Size limits for incoming and outgoing messages.
    pub async fn limits(&self) -> Result<MessageLimits, ErrorBody> {
        self.link.invoke(&GetMessageLimits {}).await
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::test_host::{Reply, TestHost};

    #[tokio::test(flavor = "multi_thread")]
    async fn operations_reach_the_host_as_its_commands() {
        let host = TestHost::start(|name, _| {
            Reply::Json(match name {
                "send_lxmf_message" => json!({ "msg_id": "m1", "client_msg_id": null }),
                "mark_read" => json!({ "unread_total": 2 }),
                "set_conversation_muted" => {
                    json!({ "hash": "00112233445566778899aabbccddeeff", "muted": true })
                }
                "api_muted_conversations" => {
                    json!({ "hashes": ["00112233445566778899aabbccddeeff"] })
                }
                _ => json!([]),
            })
        })
        .await;
        let messenger = Messenger::new(host.link.clone());
        let peer = "00112233445566778899aabbccddeeff";

        let sent = messenger.send_text(peer, "hello").await.unwrap();
        assert_eq!(sent.msg_id.as_deref(), Some("m1"));
        assert!(!sent.cancelled && sent.stop.is_none());
        assert_eq!(
            messenger
                .mark_read(peer, Some("t1"))
                .await
                .unwrap()
                .unread_total,
            2
        );
        assert!(messenger.search("field").await.unwrap().is_empty());
        assert!(messenger.set_muted(peer, true).await.unwrap().muted);
        assert_eq!(messenger.muted().await.unwrap(), [peer]);
        assert_eq!(
            host.calls(),
            [
                (
                    "send_lxmf_message".to_string(),
                    json!({ "args": {
                        "dest_hash": peer, "content": "hello", "title": null,
                        "delivery_method": null, "client_msg_id": null,
                        "identity_hash": null,
                    } })
                ),
                (
                    "mark_read".to_string(),
                    json!({ "hash": peer, "thread": "t1" })
                ),
                ("api_search_messages".to_string(), json!({ "q": "field" })),
                (
                    "set_conversation_muted".to_string(),
                    json!({ "hash": peer, "muted": true })
                ),
                ("api_muted_conversations".to_string(), json!({})),
            ]
        );
    }
}
