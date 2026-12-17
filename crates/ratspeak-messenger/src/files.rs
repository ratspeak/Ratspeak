//! Received attachments. The host streams them in bounded chunks over the
//! link, so this process never reads the host's storage.

use std::path::Path;

use ratspeak_api::messaging::{FileMetadata, GetFileMetadata, ReadFileChunk};
use ratspeak_ipc_client::{ErrorBody, HostLink, codes};
use tokio::io::AsyncWriteExt;

/// The host's per-call ceiling for chunk reads.
pub const MAX_CHUNK_BYTES: u64 = 256 * 1024;

pub async fn metadata(link: &HostLink, stored_name: &str) -> Result<FileMetadata, ErrorBody> {
    link.invoke(&GetFileMetadata {
        stored_name: stored_name.to_owned(),
    })
    .await
}

/// The name a save dialog should offer.
pub fn suggested_name(metadata: &FileMetadata) -> &str {
    Some(metadata.filename.as_str())
        .filter(|name| !name.is_empty())
        .unwrap_or("download")
}

/// Streams the file into a hidden sibling of `destination` and renames it into
/// place, so a failed transfer never leaves a truncated file under that name.
pub async fn save(
    link: &HostLink,
    stored_name: &str,
    metadata: &FileMetadata,
    destination: &Path,
) -> Result<(), ErrorBody> {
    let chunk_bytes = match metadata.chunk_bytes as u64 {
        0 => MAX_CHUNK_BYTES,
        bytes => bytes.min(MAX_CHUNK_BYTES),
    };
    let directory = destination
        .parent()
        .filter(|directory| !directory.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let (file, partial) = tempfile::Builder::new()
        .prefix(".ratspeak-")
        .suffix(".part")
        .tempfile_in(directory)
        .map_err(|_| save_failed())?
        .into_parts();
    let mut file = tokio::fs::File::from_std(file);
    // A save started on screen finishes even if the window goes to the background.
    let _hold = link.hold();

    let mut offset = 0;
    while offset < metadata.size {
        let length = chunk_bytes.min(metadata.size - offset);
        let bytes = link
            .invoke_bytes(&ReadFileChunk {
                stored_name: stored_name.to_owned(),
                offset,
                length: length as usize,
            })
            .await?;
        if bytes.len() as u64 != length {
            return Err(ErrorBody::new(
                codes::INTERNAL,
                "Attachment chunk was truncated",
            ));
        }
        file.write_all(&bytes).await.map_err(|_| save_failed())?;
        offset += length;
    }
    file.flush().await.map_err(|_| save_failed())?;
    file.sync_all().await.map_err(|_| save_failed())?;
    drop(file);
    partial.persist(destination).map_err(|_| save_failed())?;
    Ok(())
}

fn save_failed() -> ErrorBody {
    ErrorBody::new(codes::INTERNAL, "Could not save the stored file")
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde_json::Value;

    use super::*;
    use crate::test_host::{Reply, TestHost};

    fn sample(size: usize) -> Vec<u8> {
        (0..size).map(|index| (index * 31 % 251) as u8).collect()
    }

    fn metadata(size: u64, chunk_bytes: usize) -> FileMetadata {
        FileMetadata {
            mime: "application/octet-stream".into(),
            filename: "received.bin".into(),
            size,
            chunk_bytes,
            inline_image: false,
            image_width: None,
            image_height: None,
        }
    }

    /// Answers chunk reads from `data`; the chunk covering `short_at` comes
    /// back one byte short.
    fn chunks(data: Vec<u8>, short_at: Option<usize>) -> impl Fn(&str, &Value) -> Reply {
        move |name, payload| {
            assert_eq!(name, "api_file_read_chunk");
            assert_eq!(payload["storedName"], "received.bin");
            let offset = payload["offset"].as_u64().unwrap() as usize;
            let length = payload["length"].as_u64().unwrap() as usize;
            assert!(length as u64 <= MAX_CHUNK_BYTES);
            let mut chunk = data[offset..offset + length].to_vec();
            if short_at.is_some_and(|at| (offset..offset + length).contains(&at)) {
                chunk.pop();
            }
            Reply::Bytes(chunk)
        }
    }

    fn leftovers(directory: &Path, destination: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(directory)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| path != destination)
            .collect()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn every_chunk_lands_in_the_chosen_file() {
        let data = sample(10_000);
        let host = TestHost::start(chunks(data.clone(), None)).await;
        let downloads = tempfile::tempdir().unwrap();
        let destination = downloads.path().join("received.bin");

        save(
            &host.link,
            "received.bin",
            &metadata(10_000, 4_096),
            &destination,
        )
        .await
        .unwrap();
        assert_eq!(std::fs::read(&destination).unwrap(), data);
        assert!(leftovers(downloads.path(), &destination).is_empty());

        let empty = downloads.path().join("empty.bin");
        save(&host.link, "received.bin", &metadata(0, 4_096), &empty)
            .await
            .unwrap();
        assert!(std::fs::read(&empty).unwrap().is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_short_chunk_keeps_the_previous_file_and_leaves_no_partial() {
        let host = TestHost::start(chunks(sample(10_000), Some(5_000))).await;
        let downloads = tempfile::tempdir().unwrap();
        let destination = downloads.path().join("received.bin");
        std::fs::write(&destination, b"previous").unwrap();

        let error = save(
            &host.link,
            "received.bin",
            &metadata(10_000, 4_096),
            &destination,
        )
        .await
        .unwrap_err();
        assert_eq!(error.message, "Attachment chunk was truncated");
        assert_eq!(std::fs::read(&destination).unwrap(), b"previous");
        assert!(leftovers(downloads.path(), &destination).is_empty());
    }

    #[test]
    fn a_nameless_file_is_offered_as_download() {
        let mut nameless = metadata(1, 1);
        nameless.filename.clear();
        assert_eq!(suggested_name(&nameless), "download");
        assert_eq!(suggested_name(&metadata(1, 1)), "received.bin");
    }
}
