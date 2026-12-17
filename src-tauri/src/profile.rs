//! What a profile on this device already holds.

use std::path::Path;

/// A profile holds an identity: as `ratspeak_runtime::has_identity_material`
/// reads `<root>/.ratspeak` (a UI contract pins the names).
pub(crate) fn has_identity(root: &Path) -> bool {
    fn material(dir: &Path) -> bool {
        ["identity", "identity.enc", "identity.hwid"]
            .iter()
            .any(|name| dir.join(name).exists())
    }
    let profile = root.join(".ratspeak");
    material(&profile)
        || std::fs::read_dir(profile.join("identities"))
            .map(|entries| entries.flatten().any(|entry| material(&entry.path())))
            .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::has_identity;

    #[test]
    fn an_identity_is_one_the_runtime_would_open() {
        let root = std::env::temp_dir().join(format!("ratspeak-ios-client-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        assert!(!has_identity(&root));
        std::fs::create_dir_all(root.join(".ratspeak/identities/ab")).unwrap();
        assert!(!has_identity(&root), "an empty profile has none");
        std::fs::write(root.join(".ratspeak/identities/ab/identity.enc"), b"x").unwrap();
        assert!(has_identity(&root));
        std::fs::remove_dir_all(root.join(".ratspeak/identities")).unwrap();
        for name in ["identity", "identity.enc", "identity.hwid"] {
            std::fs::write(root.join(".ratspeak").join(name), b"x").unwrap();
            assert!(has_identity(&root), "{name}");
            std::fs::remove_file(root.join(".ratspeak").join(name)).unwrap();
        }
        std::fs::remove_dir_all(&root).unwrap();
    }
}
