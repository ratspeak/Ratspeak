# Dashboard checks

Run the frontend checks from the repository root with Node.js:

```sh
./dashboard/build-css.sh
for test in tests/dashboard/test_*.js; do node "$test" || exit; done
```

These checks exercise the shipped dashboard controllers and CSS. They stay
outside `dashboard/` because Tauri embeds that directory into every app build.

`test_attachment_staging.js` exercises the shipped picker and uploader with
real Blob slices and Base64, including full 256 KiB chunks, partial tails,
acknowledgements, failures and image preparation routing. Pair it with the
host's `cargo test -p ratspeak-host --test attachment_staging --locked` in
`../ratspeak-core`, which runs the staging commands against real private
staging files and image codecs.
`test_attachment_replacement.js` covers ordered cleanup, rapid replacement,
late replies, chooser retirement, native shares, and detached send ownership.
`test_attachment_download_queue.js` runs the download and image hydration
controllers together, covering queued large images, byte fidelity, small-file
budgets, failure/retry, single-flight requests, and stale cache generations.
These host checks do not replace native picker and peer-to-peer delivery checks.

`test_native_theme.js` exercises the shipped appearance controller against a
deterministic native-window/media-query model: System releases the override,
explicit modes stay explicit, rapid updates serialize, and failed saves can
return to System even when media events coalesce. It also protects the existing
Android and GTK paths. This does not replace a Windows/WebView2 OS-theme check.

`test_login_item.js` covers Settings › General › Start at login: the row
shows only where the shell offers it, one change goes through the shell at a
time and a refused one reads the real state back, and the copy and Open Login
Items button explain a login item turned off in System Settings or a copy run
from a disk image.

`test_agreement.js` covers this app's first-run agreement (`RS.kit.agreement`)
in the real gate, welcome and legal sheets over `fixtures/mini_dom.js`: both W1
choices pass through it, Back, Escape and W2's Back, documents opening above the
gate, Before you continue and Updated policies at the first ready with the app
inert behind, the gate waiting for this app's record, Settings' policy names and
order, and a browser (Web access) asking once from its own record, with no first
run. `test_web_connection.js` covers that record, kept in the browser by
`web_connection.js`. The kit's own rules are in Ratspeak Core's `test_agreement.js`.
`test_shared_kit.js` fails when `ui_kit.js`, `07-ui-components.css`,
`fixtures/mini_dom.js` or the shared legal documents differ from
`../ratspeak-core`'s: change them there, then copy them here.
