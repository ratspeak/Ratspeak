#!/usr/bin/env node
'use strict';

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var root = path.join(__dirname, '..', '..');
function read(relative) {
    return fs.readFileSync(path.join(root, relative), 'utf8');
}

var html = read('dashboard/index.html');
var voice = read('dashboard/static/js/voice_memos.js');
var messaging = read('dashboard/static/js/lxmf.js');
var css = read('dashboard/static/css/09-messaging.css');
var state = read('dashboard/static/js/state.js');
var sharedUi = read('dashboard/static/js/ui_shared.js');
var androidActivity = read('src-tauri/gen/android/app/src/main/java/org/ratspeak/android/MainActivity.kt');
var androidManifest = read('src-tauri/gen/android/app/src/main/AndroidManifest.xml');
var iosInfo = read('src-tauri/gen/apple/ratspeak_iOS/Info.plist');
// macOS: the host's helper records, so the messenger asks for no microphone.
var macInfo = read('src-tauri/Info.plist');

assert(html.includes('id="voice-memo-record-btn"'));
assert(html.includes('id="lxmf-voice-recorder"'));
assert(html.includes('id="voice-memo-pause-btn"'));
assert(html.includes('id="voice-memo-stop-btn"'));
assert(html.includes('id="voice-memo-send-btn"'));
assert(html.includes('<div class="cmp-row voice-memo-recorder" id="lxmf-voice-recorder"'),
    'voice recording is a row of the same composer pill');
assert(html.includes('class="cmp-rec voice-memo-field"'),
    'the recording surface must replace only the text-input slot');
assert(html.indexOf('id="voice-memo-discard-btn"') < html.indexOf('class="cmp-rec voice-memo-field"') &&
    html.indexOf('class="cmp-rec voice-memo-field"') < html.indexOf('id="voice-memo-stop-btn"'),
    'discard, recording field, and primary action must keep the normal composer order');
assert(html.indexOf('/static/js/lxmf.js') < html.indexOf('/static/js/voice_memos.js'),
    'voice memos must extend the established LXMF composer after it loads');

var localCommands = JSON.parse(
    state.match(/var _RS_LOCAL_COMMANDS = Object\.freeze\((\[[\s\S]*?\])\);/)[1].replace(/'/g, '"')
);
for (var command of [
    'voice_memo_start',
    'voice_memo_status',
    'voice_memo_pause',
    'voice_memo_stop',
    'voice_memo_cancel',
    'send_lxmf_voice_message',
    'voice_memo_playback_start',
    'voice_memo_playback_session_stop',
    'voice_memo_decode_data',
    'voice_memo_decode_stored',
    'voice_memo_inspect_stored',
]) {
    // Recording, encoding and playback run in Ratspeak Core's host.
    assert((voice + messaging).includes("RS.invoke('" + command + "'") ||
        messaging.includes("_invokeSend('" + command + "'"), command + ' must be invoked');
    assert(!localCommands.includes(command), command + ' must be forwarded to the host');
}

assert(voice.includes("RS.mediaPermissions.request({ audio: true })"),
    'recording must use the unified native permission broker, which says when it asked');
assert(voice.includes('RS.composer.dismissForReplacement'),
    'recording must share the composer keyboard-dismiss transition');
assert(sharedUi.includes('RS.composer.dismissForReplacement'),
    'composer replacements need one shared mobile keyboard transition');
assert(state.includes('function _rsNativeMicrophonePermission(audio)'),
    'iOS must keep its native microphone permission broker');
assert(state.includes("ctx.state === 'suspended' || ctx.state === 'interrupted'"),
    'iOS audio interruptions must be resumed before voice-message playback');
assert(!state.includes("_rsAudioPlaybackUnlocked = ctx.state === 'running' || ctx.state === 'interrupted'"),
    'an interrupted iOS audio context must never be treated as already unlocked');
assert(state.includes("ctx.state !== 'interrupted' &&") && state.includes("ctx.state !== 'closed'"),
    'shared audio readiness must exclude interrupted and closed contexts');
assert(state.includes('isTauriMobile() &&') && state.includes('isIOS()'),
    'iOS must request permission through the same native API used for capture');
assert(voice.includes("error.code === 'conflict'") &&
    voice.includes('audioBusy && error.message ? error.message : START_FAILURE_MESSAGE'),
    'only the reviewed microphone-contention error may replace the generic start toast');
assert(voice.includes("record.addEventListener('pointerdown'"),
    'touch-and-hold recording must start immediately on pointer-down');
assert(voice.includes("setRecorderState('review')"),
    'recordings must be reviewed before transfer');
assert(voice.includes("'Voice message queued to send'") &&
    !voice.includes("announce('Voice message sent')"),
    'backend admission must not be announced as network delivery');
assert(voice.includes('stop.disabled = busy'),
    'the stable stop-action slot must remain present but inert during native transitions');
assert(voice.includes('conversationOwnerIsCurrent(recordingOwner)'),
    'a draft must never cross canonical conversation ownership');
assert(voice.includes('recordingStartRetirement === startPromise') &&
    voice.includes('recordingStartRetirement = pendingStart'),
    'an unknown native start must remain owned until its returned session is exactly cancelled');
assert(voice.includes('if (!eventSessionId || !recordingSessionId || eventSessionId !== recordingSessionId) return;'),
    'native recording events must require an installed exact session');
assert(messaging.includes("RS.listen('contact_added'") &&
    !messaging.slice(messaging.indexOf("RS.listen('contact_added'"), messaging.indexOf('function _aboutClassifyIface')).includes('lxmfActiveContact ='),
    'contact-added events must remain observational and never navigate');
assert(voice.includes("document.addEventListener('visibilitychange'"),
    'an unseen WebView must not keep the microphone active');
assert(voice.includes("window.addEventListener('pagehide'"),
    'a replaced mobile WebView must not keep the microphone active');
assert(!voice.includes('startVoiceMemoAudioSession') && !voice.includes('stopVoiceMemoAudioSession'),
    'Android memo audio lifetime must not be owned by the replaceable WebView');
assert(voice.includes('MAX_PLAYBACK_BYTES'),
    'decoded WAV object URLs must live in a bounded cache');
assert(voice.includes('cacheGeneration !== mediaCacheGeneration') &&
    voice.includes('var token = ++draftExpirySequence') &&
    voice.includes('if (draftExpiryTokenByKey[key] !== token) return;'),
    'decode/metadata use cache generations while draft expiry uses a non-reusable ABA token');
assert(state.includes('RS.voiceMemos.releaseInactiveMedia(!!critical)') &&
    state.includes('_rsAttachmentMemoryPressure(payload && payload.critical)'),
    'critical native pressure must reach the active voice media owner');
assert(voice.includes("RS.audioPlayback.ensure({ installUnlock: true })"),
    'desktop media playback must retain the shared audio unlock path');
assert(voice.includes("RS.invoke('voice_memo_playback_start'"),
    'mobile playback must start native PCM output from the bounded Ogg/Opus source');
assert(voice.includes("RS.invoke('voice_memo_playback_session_stop'"),
    'mobile playback must stop its exact native worker on pause, end, and handoff');
assert(voice.includes('leaseId = stoppingLease') &&
    voice.includes('nativeMobilePlaybackByLease[stoppingLease] = handle'),
    'a failed native stop must retain the exact lease for a later teardown retry');
assert(voice.includes('if (usesNativeVoiceMemoPlayback()) return createNativeMobilePlayback(item);') &&
    voice.includes('return createMediaPlayback(item);'),
    'playback dispatch must use native mobile output without changing desktop media output');
assert(voice.includes('if (usesNativeVoiceMemoPlayback()) {') &&
    voice.includes('var decode = decodeDraftOrStored(source).then'),
    'mobile playback must bypass WAV expansion while desktop retains its media path');
assert(voice.indexOf('stopAnyPlayback().then', voice.indexOf('function cancelForCall()')) <
    voice.indexOf("if (recorderState === 'idle')", voice.indexOf('function cancelForCall()')),
    'starting a call must stop memo playback even when the recorder is idle');
assert(!voice.includes('voice-memo-player-speed') && !voice.includes('playbackSpeed'),
    'voice messages must not expose distracting playback-speed controls');
assert(voice.includes("waveform.setAttribute('aria-disabled', seekAvailable ? 'false' : 'true')"),
    'waveform seeking must only become interactive with an exact live playback handle');
assert(voice.includes('if (!playbackAttemptIsCurrent(coordinator, audio)) return false;'),
    'play and recovery completions must be fenced to their captured coordinator and audio handle');
assert(!html.includes('voice-memo-icon-resume') && !html.includes('voice-memo-icon-pause'),
    'recorder actions must render one stateful icon instead of stacked play/pause glyphs');
assert(voice.includes('class="voice-memo-player-icon"') &&
    !voice.includes('voice-memo-player-icon-play') &&
    !voice.includes('voice-memo-player-icon-pause'),
    'message playback must render exactly one stateful play/pause glyph');
var voiceSend = messaging.split('function sendLxmfVoiceMemo(')[1].split('window.sendLxmfVoiceMemo')[0];
assert(voiceSend.includes("_invokeSend('send_lxmf_voice_message'"));
assert(voiceSend.includes('voiceDraft.staging_token'));
assert(!voiceSend.includes('send_lxmf_with_staged_attachment'));
assert(!voiceSend.includes('_stageAttachmentBlob'));
assert(!voiceSend.includes('data_base64'));
assert(messaging.includes("_updateConversationPreview(targetHash, 'Voice message'"));
assert(messaging.includes('msg.audio && window.RS && RS.voiceMemos ? RS.voiceMemos.renderAudio(msg.audio, msg)'));
assert(messaging.includes('RS.voiceMemos.hydratePlayers(container)'));
assert(voice.includes('Number(audio && audio.mode) === 0x10'));
assert(voice.includes('var unsupported = !isAudio(audio) || audio.supported === false'));
assert(voice.includes('data-audio-supported'));
assert(voice.includes('Array.from({ length: BAR_COUNT }, function() { return 0; })'),
    'received audio without decoded metadata must use a neutral waveform');
assert(!voice.includes('.lxvm') && !messaging.includes('.lxvm'));


assert(/\.cmp-pill \{[^}]*background: var\(--input-bg\);/.test(css) &&
    !/\.voice-memo-(?:field|recorder) \{[^}]*background:/.test(css),
    'the recorder sits in the composer pill and its themed input surface, never a second pill');
assert(voice.includes("classes = ['is-recorded']") && voice.includes("classes.push('is-live')"),
    'the live waveform must distinguish captured signal from its single newest sample');
assert(voice.includes("class=\"is-empty\""),
    'the live waveform must leave uncaptured timeline slots visibly empty');
assert(/\.voice-memo-waveform > span\.is-recorded \{ background: var\(--text-secondary\); \}/.test(css) &&
    /\.voice-memo-waveform > span\.is-live \{ background: var\(--status-error\); \}/.test(css),
    'captured samples are quiet; only the newest live sample takes the recording color');
assert(voice.includes('setPlaybackWaveformProgress(waveform, draft.waveform || [], fraction)') &&
    voice.includes("waveform.style.setProperty('--voice-playback-unplayed'") &&
    voice.includes("voice-memo-waveform-layer voice-memo-waveform-played"),
    'preview and message playback must share one stable elapsed-waveform treatment');
assert(/\.voice-memo-waveform-played\s*\{[\s\S]*?clip-path:\s*inset\(0 var\(--voice-playback-unplayed\) 0 0\)/.test(css) &&
    /\.voice-memo-waveform-played\s*>\s*span\s*\{[\s\S]*?background:\s*var\(--accent-ink\)/.test(css),
    'elapsed waveform audio must reveal the accent over the muted base');
assert(/prefers-reduced-motion:[^)]*reduce[\s\S]*?voice-memo/.test(css),
    'voice animation must honor reduced motion');
assert(css.includes('@media (max-width: 768px), (pointer: coarse) { .cmp { --cmp-slot: 44px; } }') &&
    /\.voice-memo-field \{[^}]*height: var\(--cmp-slot\);/.test(css),
    'mobile recorder controls and field keep the 44px composer slot');
assert(voice.includes('<button class="ui-btn ui-btn--icon voice-memo-player-play"'),
    'mobile voice-message playback uses the kit icon button and its 44px touch size');
assert(androidManifest.includes('android.permission.RECORD_AUDIO'));
assert(!androidActivity.includes('startVoiceMemoAudioSession'));
// The recording's audio focus and microphone service type are the network
// service's; ratspeak-core's own suite holds them.
assert(iosInfo.includes('voice messages'));
assert(!macInfo.includes('NSMicrophoneUsageDescription'));

console.log('Voice memo tests passed');
