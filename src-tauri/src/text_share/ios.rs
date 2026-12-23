//! iPhone and iPad: the share sheet's entry (`RatspeakShare`) leaves what was shared in the App Group;
//! this takes it into the queue. Both stay under data protection, out of backups, and only until sent.
use super::model::{self, Attachment, Inbox};
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};

const CHUNK_BYTES: usize = 4 * 1024 * 1024;

#[derive(Deserialize)]
struct Arrival {
    id: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    subject: String,
    name: Option<String>,
    mime: Option<String>,
    size: Option<usize>,
}

pub(super) struct Folders {
    /// The share sheet's: one folder for each share, `share.json` written last.
    pub incoming: PathBuf,
    /// Ratspeak's own: the queue, and each item's file under its id.
    pub kept: PathBuf,
}

impl Folders {
    fn queue(&self) -> PathBuf {
        self.kept.join("queue.json")
    }

    pub fn read(&self) -> Result<String, String> {
        match fs::read_to_string(self.queue()) {
            Ok(raw) => Ok(raw),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
            Err(_) => Err("What you shared could not be read. Share it again.".into()),
        }
    }

    pub fn write(&self, raw: &str) -> Result<(), String> {
        let next = self.kept.join("queue.new");
        fs::write(&next, raw)
            .and_then(|()| fs::rename(&next, self.queue()))
            .map_err(|_| "Could not save what you shared. Check your storage and retry.".into())
    }

    pub fn prune(&self, ids: &[&str]) -> Result<(), String> {
        for entry in fs::read_dir(&self.kept).into_iter().flatten().flatten() {
            let name = entry.file_name();
            let Some(name) = name.to_str().filter(|name| model::valid_hash(name)) else {
                continue;
            };
            if !ids.contains(&name) {
                fs::remove_file(entry.path()).map_err(|_| "Shared file cleanup failed.")?;
            }
        }
        Ok(())
    }

    /// One part of an item's file.
    pub fn chunk(&self, id: &str, offset: u64) -> Result<Vec<u8>, String> {
        use std::io::{Read as _, Seek as _};
        let gone = |_| "What you shared could not be read. Share it again.".to_owned();
        if !model::valid_hash(id) {
            return Err("Invalid share identifier.".into());
        }
        let mut file = fs::File::open(self.kept.join(id)).map_err(gone)?;
        file.seek(std::io::SeekFrom::Start(offset)).map_err(gone)?;
        let mut bytes = Vec::new();
        file.take(CHUNK_BYTES as u64)
            .read_to_end(&mut bytes)
            .map_err(gone)?;
        Ok(bytes)
    }

    /// Takes each finished share into the queue and leaves nothing behind in the App Group.
    pub fn take_in(
        &self,
        transaction: impl Fn(&mut dyn FnMut(&mut Inbox) -> Result<bool, String>) -> Result<bool, String>,
    ) -> bool {
        let mut any = false;
        for entry in fs::read_dir(&self.incoming).into_iter().flatten().flatten() {
            let folder = entry.path();
            // Still being written, or not the share sheet's.
            let Ok(raw) = fs::read(folder.join("share.json")) else {
                continue;
            };
            let taken = serde_json::from_slice(&raw)
                .map_err(|_| "unreadable".to_owned())
                .and_then(|arrival: Arrival| {
                    transaction(&mut |inbox| self.accept(inbox, &arrival, &folder))
                });
            match taken {
                Ok(new) => any |= new,
                Err(_) => tracing::warn!(reason = "share_refused", "a share could not be taken in"),
            }
            let _ = fs::remove_dir_all(&folder);
        }
        any
    }

    fn accept(&self, inbox: &mut Inbox, arrival: &Arrival, folder: &Path) -> Result<bool, String> {
        let (id, text, subject) = (&arrival.id, &arrival.text, &arrival.subject);
        let (Some(name), Some(mime), Some(size)) = (&arrival.name, &arrival.mime, arrival.size)
        else {
            return inbox.accept(id, text, subject);
        };
        let attachment = Attachment {
            name: model::short_name(name),
            mime: mime.clone(),
            size,
        };
        let new = inbox.accept_attachment(id, text, subject, attachment)?;
        if new {
            let file = folder.join("file");
            let actual = fs::metadata(&file).map(|file| file.len()).unwrap_or(0);
            if actual != size as u64 {
                return Err("What you shared is incomplete.".into());
            }
            // The two containers can be on different volumes.
            fs::copy(&file, self.kept.join(id)).map_err(|_| "Could not save what you shared.")?;
        }
        Ok(new)
    }
}

#[cfg(target_os = "ios")]
pub(super) mod device {
    use super::Folders;
    use crate::text_share::service;
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::NSString;
    use std::path::Path;
    use std::sync::OnceLock;
    use tauri::Manager;

    fn folders() -> Result<&'static Folders, String> {
        static FOLDERS: OnceLock<Folders> = OnceLock::new();
        if let Some(folders) = FOLDERS.get() {
            return Ok(folders);
        }
        let missing = || "Sharing is not ready yet. Try again.".to_owned();
        let group = ratspeak_shell::ios_group::paths().ok_or_else(missing)?;
        // The caches folder is never backed up.
        let kept = service::app()
            .and_then(|app| app.path().app_cache_dir().ok())
            .ok_or_else(missing)?
            .join("shared-items");
        std::fs::create_dir_all(&kept).map_err(|_| missing())?;
        protect(&kept);
        Ok(FOLDERS.get_or_init(|| Folders {
            incoming: group.container().join("Library/Shares"),
            kept,
        }))
    }

    /// Unreadable while the phone is locked; files made in it take the same class.
    fn protect(folder: &Path) {
        let (Some(manager), Some(dictionary), Some(path)) = (
            AnyClass::get(c"NSFileManager"),
            AnyClass::get(c"NSDictionary"),
            folder.to_str(),
        ) else {
            return;
        };
        let (key, class, path) = (
            NSString::from_str("NSFileProtectionKey"),
            NSString::from_str("NSFileProtectionComplete"),
            NSString::from_str(path),
        );
        // SAFETY: the documented signatures; every argument is an NSString or an NSDictionary of them.
        let set: bool = unsafe {
            let manager: Retained<AnyObject> = msg_send![manager, defaultManager];
            let attributes: Retained<AnyObject> =
                msg_send![dictionary, dictionaryWithObject: &*class, forKey: &*key];
            let error = std::ptr::null_mut::<*mut AnyObject>();
            msg_send![&*manager, setAttributes: &*attributes, ofItemAtPath: &*path, error: error]
        };
        if !set {
            tracing::warn!(reason = "share_folder_unprotected", "no data protection");
        }
    }

    pub(in crate::text_share) fn read() -> Result<String, String> {
        folders()?.read()
    }

    pub(in crate::text_share) fn write(raw: &str) -> Result<(), String> {
        folders()?.write(raw)
    }

    pub(in crate::text_share) fn prune_files(ids: &[&str]) -> Result<(), String> {
        folders()?.prune(ids)
    }

    pub(in crate::text_share) fn chunk(id: &str, offset: u64) -> Result<Vec<u8>, String> {
        folders()?.chunk(id, offset)
    }

    /// What the share sheet left and nobody took in, for a reset.
    pub(in crate::text_share) fn drop_arrivals() {
        if let Ok(folders) = folders() {
            let _ = std::fs::remove_dir_all(&folders.incoming);
        }
    }

    pub(in crate::text_share) fn take_in() {
        if let Ok(folders) = folders() {
            folders.take_in(|edit| service::transaction(edit));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    fn folders(test: &str) -> Folders {
        let root =
            std::env::temp_dir().join(format!("ratspeak-share-{test}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let folders = Folders {
            incoming: root.join("group/Library/Shares"),
            kept: root.join("caches/shared-items"),
        };
        fs::create_dir_all(&folders.kept).unwrap();
        folders
    }

    fn arrive(folders: &Folders, id: &str, json: Option<&str>, file: &[u8]) {
        let folder = folders.incoming.join(id);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("file"), file).unwrap();
        if let Some(json) = json {
            fs::write(
                folder.join("share.json"),
                json.replace("ID", &format!("\"{id}\"")),
            )
            .unwrap();
        }
    }

    fn take_in(folders: &Folders, inbox: &RefCell<Inbox>) -> bool {
        folders.take_in(|edit| model::transaction(&mut inbox.borrow_mut(), edit, |_| Ok(())))
    }

    #[test]
    fn a_finished_share_is_taken_in_once_and_leaves_the_group() {
        let folders = folders("taken");
        let inbox = RefCell::new(Inbox::default());
        assert!(!take_in(&folders, &inbox), "no folder yet");
        arrive(&folders, A, None, b"half");
        assert!(!take_in(&folders, &inbox));
        assert!(folders.incoming.join(A).exists(), "still being written");
        arrive(
            &folders,
            A,
            Some(
                r#"{"id":ID,"text":"","subject":"","name":"beach.jpg","mime":"image/jpeg","size":5}"#,
            ),
            b"photo",
        );
        assert!(take_in(&folders, &inbox));
        assert!(!folders.incoming.join(A).exists());
        assert_eq!(folders.chunk(A, 0).unwrap(), b"photo");
        assert_eq!(folders.chunk(A, 2).unwrap(), b"oto");
        assert!(folders.chunk("../queue.json", 0).is_err());
        assert_eq!(
            inbox.borrow().items[0].attachment.as_ref().unwrap().name,
            "beach.jpg"
        );

        arrive(
            &folders,
            B,
            Some(r#"{"id":ID,"text":"https://example.org","subject":"A page"}"#),
            b"",
        );
        assert!(take_in(&folders, &inbox));
        let items = inbox.borrow().items.clone();
        assert_eq!(items.len(), 1, "the photo nobody was picked for gives way");
        assert_eq!(items[0].text, "A page\n\nhttps://example.org");
        folders.prune(&[]).unwrap();
        assert!(folders.chunk(A, 0).is_err());
    }

    #[test]
    fn a_broken_share_is_dropped_and_the_queue_survives_a_restart() {
        let folders = folders("broken");
        let inbox = RefCell::new(Inbox::default());
        for bad in [
            "not json",
            r#"{"id":"../x","text":"hello"}"#,
            r#"{"id":ID,"text":"  "}"#,
            r#"{"id":ID,"name":"a.pdf","mime":"application/pdf","size":9}"#,
        ] {
            arrive(&folders, A, Some(bad), b"short");
            assert!(!take_in(&folders, &inbox), "{bad}");
            assert!(!folders.incoming.join(A).exists(), "{bad}");
        }
        assert!(inbox.borrow().items.is_empty());
        assert_eq!(folders.read().unwrap(), "");
        folders.write("one").unwrap();
        folders.write("two").unwrap();
        assert_eq!(folders.read().unwrap(), "two");
        folders.prune(&[]).unwrap();
        assert_eq!(folders.read().unwrap(), "two");
    }
}
