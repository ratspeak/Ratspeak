import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Ratspeak in the share sheet. It leaves what was shared in the App Group, where Ratspeak takes it in
/// (`src/text_share/ios.rs`), and opens Ratspeak to pick a person. It sends nothing itself.
@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private struct Shared: Encodable {
        var id: String
        var text = ""
        var subject = ""
        var name: String?
        var mime: String?
        var size: Int?
    }

    private enum Refused: Error { case empty, tooLarge }

    private static let maxBytes = 128_000_000
    /// What Ratspeak's own photo steps read; any other picture becomes a JPEG here.
    private static let readable: [UTType] = [.jpeg, .png, .gif, .webP]
    private static let jpegSide = 4096
    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let spinner = UIActivityIndicatorView(style: .large)
        spinner.center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        spinner.autoresizingMask = [
            .flexibleTopMargin, .flexibleBottomMargin, .flexibleLeftMargin, .flexibleRightMargin,
        ]
        spinner.startAnimating()
        view.addSubview(spinner)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task { @MainActor in
            do {
                try await keep()
                openRatspeak()
            } catch Refused.tooLarge {
                say("This file is too large", "Files can be up to 128 MB.")
            } catch {
                say("Ratspeak couldn’t read this", "Try sharing it again.")
            }
        }
    }

    private func keep() async throws {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "RatspeakAppGroup") as? String,
            let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
        else { throw Refused.empty }
        let files = FileManager.default
        let inbox = container.appendingPathComponent("Library/Shares", isDirectory: true)
        // One share at a time: this one takes the place of one Ratspeak never took in.
        try? files.removeItem(at: inbox)
        var shared = Shared(id: UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased())
        let folder = inbox.appendingPathComponent(shared.id, isDirectory: true)
        try files.createDirectory(
            at: folder, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
        do {
            try await read(into: &shared, folder: folder)
            // Written last: a folder without it is not a share yet.
            try JSONEncoder().encode(shared).write(
                to: folder.appendingPathComponent("share.json"), options: [.atomic, .completeFileProtection])
        } catch {
            try? files.removeItem(at: inbox)
            throw error
        }
    }

    private func read(into shared: inout Shared, folder: URL) async throws {
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        let providers = items.flatMap { $0.attachments ?? [] }
        let said = items.compactMap { $0.attributedContentText?.string }.first { !$0.isEmpty } ?? ""
        let isFile = { (provider: NSItemProvider) in
            provider.has(.fileURL) || [.image, .audiovisualContent, .pdf].contains { provider.has($0) }
        }
        let file = providers.first(where: isFile)
        if let link = providers.first(where: { $0.has(.url) && !$0.has(.fileURL) }) {
            shared.text = (try await link.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL)?.absoluteString ?? ""
        } else if let text = providers.first(where: { $0.has(.plainText) && !isFile($0) }) {
            shared.text = try await text.text()
        }
        if shared.text.isEmpty { shared.text = said } else { shared.subject = String(said.prefix(500)) }
        if let file = file ?? (shared.text.isEmpty ? providers.first(where: { $0.has(.data) }) : nil) {
            (shared.name, shared.mime, shared.size) = try await copy(file, to: folder.appendingPathComponent("file"))
        }
        if shared.name == nil && shared.text.isEmpty { throw Refused.empty }
    }

    private func copy(_ provider: NSItemProvider, to target: URL) async throws -> (String, String, Int) {
        let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }.filter { $0.conforms(to: .data) }
        guard let type = types.first(where: { Self.readable.contains($0) }) ?? types.first else { throw Refused.empty }
        let suggested = provider.suggestedName
        return try await withCheckedThrowingContinuation { done in
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { source, error in
                done.resume(with: Result {
                    guard let source = source else { throw error ?? Refused.empty }
                    var name = source.lastPathComponent
                    if let suggested = suggested, !suggested.isEmpty {
                        let ending = source.pathExtension
                        name = ending.isEmpty || suggested.lowercased().hasSuffix("." + ending.lowercased())
                            ? suggested : suggested + "." + ending
                    }
                    var kept = type
                    if type.conforms(to: .image), !Self.readable.contains(type), Self.writeJpeg(source, to: target) {
                        kept = .jpeg
                        name = (name as NSString).deletingPathExtension + ".jpg"
                    } else {
                        try FileManager.default.copyItem(at: source, to: target)
                    }
                    let size = try target.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                    if size == 0 { throw Refused.empty }
                    if size > Self.maxBytes { throw Refused.tooLarge }
                    try FileManager.default.setAttributes(
                        [.protectionKey: FileProtectionType.complete], ofItemAtPath: target.path)
                    return (name, kept.preferredMIMEType ?? "application/octet-stream", size)
                })
            }
        }
    }

    /// Decodes at the size it writes, so a large photo stays within an extension's memory.
    private static func writeJpeg(_ source: URL, to target: URL) -> Bool {
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: jpegSide,
        ] as CFDictionary
        guard let read = CGImageSourceCreateWithURL(source as CFURL, nil),
            let picture = CGImageSourceCreateThumbnailAtIndex(read, 0, options),
            let write = CGImageDestinationCreateWithURL(target as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else { return false }
        CGImageDestinationAddImage(write, picture, [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
        return CGImageDestinationFinalize(write)
    }

    private func openRatspeak() {
        // Only Ratspeak 2 answers this scheme.
        let url = URL(string: "ratspeak-2://share")!
        var responder: UIResponder? = self
        while let next = responder {
            if let app = next as? UIApplication {
                app.open(url, options: [:]) { [weak self] opened in
                    opened ? self?.finish() : self?.sayOpen()
                }
                return
            }
            responder = next.next
        }
        sayOpen()
    }

    private func sayOpen() { say("Open Ratspeak to send this", "It’s ready there.") }

    private func say(_ title: String, _ message: String) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in self?.finish() })
        present(alert, animated: true)
    }

    private func finish() { extensionContext?.completeRequest(returningItems: nil) }
}

extension NSItemProvider {
    fileprivate func has(_ type: UTType) -> Bool { hasItemConformingToTypeIdentifier(type.identifier) }

    fileprivate func text() async throws -> String {
        try await withCheckedThrowingContinuation { done in
            _ = loadObject(ofClass: NSString.self) { text, error in
                if let text = text as? String { done.resume(returning: text) }
                else { done.resume(throwing: error ?? CocoaError(.fileReadCorruptFile)) }
            }
        }
    }
}
