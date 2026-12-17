//! Ratspeak Core's grant for a link that acts. Any app can open `ratspeak://`,
//! so a link that rings, answers or places a call, or starts the Move, acts
//! only with the single-use grant Ratspeak Core writes into the App Group just
//! before it opens that link (`RatspeakLinkGrant` in its
//! `RatspeakAlertHandoff.swift`): a random token, the link and when, with the
//! token also the link's last `auth` pair. Taking the grant removes it; a link
//! without one only navigates.

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use url::Url;

/// In the group's `Library`, beside `host-state.json`.
pub(crate) const FILE: &str = "link-grant.json";
const AUTH: &str = "auth=";
const TOKEN_LEN: usize = 64;
/// How long a grant waits for Ratspeak to open its link.
pub(crate) const LIFETIME: Duration = Duration::from_secs(60);

/// A link as Ratspeak acts on it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Opened {
    /// Without its `auth` pair.
    pub url: Url,
    pub granted: bool,
}

#[derive(Deserialize)]
struct Grant {
    token: String,
    link: String,
    /// Unix seconds.
    created: f64,
}

/// The link without its trailing `auth=<64 hex>` pair, and that token.
fn split(link: &str) -> Option<(&str, &str)> {
    let at = link.rfind(AUTH)?;
    let token = &link[at + AUTH.len()..];
    let rest = link[..at].strip_suffix(['?', '&'])?;
    (token.len() == TOKEN_LEN
        && token
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')))
    .then_some((rest, token))
}

fn same_token(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |diff, (x, y)| diff | (x ^ y))
            == 0
}

/// Takes the pending grant, renamed aside before it is read so no two links share it.
fn take(library: &Path) -> Option<Grant> {
    static TAKEN: AtomicU64 = AtomicU64::new(0);
    let aside = library.join(format!(
        ".{FILE}.{}.{}",
        std::process::id(),
        TAKEN.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::rename(library.join(FILE), &aside).ok()?;
    let bytes = std::fs::read(&aside);
    let _ = std::fs::remove_file(&aside);
    serde_json::from_slice(&bytes.ok()?).ok()
}

fn valid(grant: &Grant, link: &Url, token: &str, now: SystemTime) -> bool {
    let Ok(now) = now.duration_since(UNIX_EPOCH) else {
        return false;
    };
    let age = now.as_secs_f64() - grant.created;
    same_token(&grant.token, token)
        && (-1.0..=LIFETIME.as_secs_f64()).contains(&age)
        && Url::parse(&grant.link).is_ok_and(|granted| granted == *link)
}

/// Each link without its `auth` pair, granted when it carried the pending
/// grant for exactly itself. Only a link with a token takes the grant.
pub(crate) fn open(library: Option<&Path>, urls: &[Url], now: SystemTime) -> Vec<Opened> {
    urls.iter()
        .filter_map(|url| {
            let Some((link, token)) = split(url.as_str()) else {
                return Some(Opened {
                    url: url.clone(),
                    granted: false,
                });
            };
            let url = Url::parse(link).ok()?;
            let granted = library
                .and_then(take)
                .is_some_and(|grant| valid(&grant, &url, token, now));
            Some(Opened { url, granted })
        })
        .collect()
}

#[cfg(target_os = "ios")]
pub(crate) fn opened(urls: &[Url]) -> Vec<Opened> {
    let library = ratspeak_shell::ios_group::paths().map(|group| group.container().join("Library"));
    open(library.as_deref(), urls, SystemTime::now())
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const CALL_BACK: &str = "ratspeak://call?to=00112233445566778899aabbccddeeff";

    struct Group(std::path::PathBuf);

    impl Group {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("ratspeak-link-grant-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn grant(&self, token: &str, link: &str, created: f64) {
            let record = serde_json::json!({ "token": token, "link": link, "created": created });
            std::fs::write(self.0.join(FILE), record.to_string()).unwrap();
        }

        fn open(&self, link: &str, now: f64) -> Vec<Opened> {
            let now = UNIX_EPOCH + Duration::from_secs_f64(now);
            open(Some(&self.0), &[Url::parse(link).unwrap()], now)
        }

        fn pending(&self) -> bool {
            self.0.join(FILE).exists()
        }
    }

    impl Drop for Group {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn with(link: &str, token: &str) -> String {
        let sep = if link.contains('?') { '&' } else { '?' };
        format!("{link}{sep}auth={token}")
    }

    fn granted(opened: &[Opened]) -> Vec<(String, bool)> {
        opened
            .iter()
            .map(|opened| (opened.url.to_string(), opened.granted))
            .collect()
    }

    #[test]
    fn a_link_with_its_grant_acts_once() {
        let group = Group::new("once");
        group.grant(TOKEN, CALL_BACK, 1_000.0);
        let link = with(CALL_BACK, TOKEN);
        assert_eq!(
            granted(&group.open(&link, 1_010.0)),
            [(CALL_BACK.into(), true)]
        );
        assert!(!group.pending(), "taken");
        assert_eq!(
            granted(&group.open(&link, 1_011.0)),
            [(CALL_BACK.into(), false)],
            "a second delivery only navigates"
        );
        // The Move's link has no query of its own.
        group.grant(TOKEN, "ratspeak://move", 1_000.0);
        assert_eq!(
            granted(&group.open(&with("ratspeak://move", TOKEN), 1_000.5)),
            [("ratspeak://move".into(), true)]
        );
    }

    #[test]
    fn a_link_any_other_app_opens_only_navigates() {
        let group = Group::new("forged");
        // No token: the grant waits for Ratspeak Core's own link.
        group.grant(TOKEN, CALL_BACK, 1_000.0);
        assert_eq!(
            granted(&group.open(CALL_BACK, 1_000.0)),
            [(CALL_BACK.into(), false)]
        );
        assert!(group.pending());
        let other = "ratspeak://call?to=ffeeddccbbaa99887766554433221100";
        let wrong = TOKEN.replace('0', "1");
        for (link, why) in [
            (with(CALL_BACK, &wrong), "another token"),
            (with(other, TOKEN), "another link"),
        ] {
            group.grant(TOKEN, CALL_BACK, 1_000.0);
            assert!(
                group
                    .open(&link, 1_000.0)
                    .iter()
                    .all(|opened| !opened.granted),
                "{why}"
            );
            assert!(!group.pending(), "{why}: a guess spends the grant");
        }
        // Too old, from the future, or none at all.
        for created in [1_000.0 - 61.0, 1_002.0, f64::NAN] {
            group.grant(TOKEN, CALL_BACK, created);
            assert!(
                !group.open(&with(CALL_BACK, TOKEN), 1_000.0)[0].granted,
                "{created}"
            );
        }
        assert!(
            !group.open(&with(CALL_BACK, TOKEN), 1_000.0)[0].granted,
            "none"
        );
        assert!(
            !open(
                None,
                &[Url::parse(&with(CALL_BACK, TOKEN)).unwrap()],
                SystemTime::now()
            )[0]
            .granted
        );
        std::fs::write(group.0.join(FILE), "{").unwrap();
        assert!(
            !group.open(&with(CALL_BACK, TOKEN), 1_000.0)[0].granted,
            "unreadable"
        );
    }

    #[test]
    fn only_a_trailing_well_formed_token_is_split_off() {
        assert_eq!(split(&with(CALL_BACK, TOKEN)), Some((CALL_BACK, TOKEN)));
        assert_eq!(
            split(&with("ratspeak://move", TOKEN)),
            Some(("ratspeak://move", TOKEN))
        );
        for link in [
            CALL_BACK.to_owned(),
            with(CALL_BACK, &TOKEN[1..]),
            with(CALL_BACK, &TOKEN.to_uppercase()),
            format!("{CALL_BACK}&auth={TOKEN}&x=1"),
            format!("{CALL_BACK}xauth={TOKEN}"),
        ] {
            assert_eq!(split(&link), None, "{link}");
        }
        // Left whole, the `auth` pair keeps an action link from parsing at all.
        let group = Group::new("split");
        let odd = format!("{CALL_BACK}&auth=1");
        assert_eq!(granted(&group.open(&odd, 0.0)), [(odd, false)]);
        assert!(same_token(TOKEN, TOKEN) && !same_token(TOKEN, &TOKEN[1..]));
    }
}
