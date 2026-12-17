/* Ratspeak voice messages: native Opus/Codec2 capture, review, and playback.
 * The native runtime owns microphone and codec state. This module owns only
 * the composer/player interaction so it can share LXMF's proven send path. */
(function() {
    'use strict';

    var BAR_COUNT = 42;
    var recorderState = 'idle';
    var available = false;
    var paused = false;
    var draft = null;
    var liveWaveform = [];
    var draftByKey = Object.create(null);
    var metadataByStoredName = Object.create(null);
    var playbackByKey = Object.create(null);
    var playbackOrder = [];
    var playbackBytes = 0;
    var playbackInFlightByKey = Object.create(null);
    var retiredPlaybackKeys = Object.create(null);
    var metadataOrder = [];
    var draftExpiryTokenByKey = Object.create(null);
    var draftExpirySequence = 0;
    var mediaCacheGeneration = 0;
    var MAX_PLAYBACK_ITEMS = 6;
    var MAX_PLAYBACK_BYTES = 36 * 1024 * 1024;
    var MAX_METADATA_ITEMS = 128;
    var activeAudio = null;
    var activeKey = '';
    var recordingTarget = '';
    var recordingOwner = null;
    var recordingGeneration = 0;
    var recordingSessionId = '';
    var recordingMaxDuration = 300000;
    var recordingStartPromise = null;
    var recordingStartRetirement = null;
    var recordingDiscardPromise = null;
    var recordingSendAdmissionStarted = false;
    var playbackGeneration = 0;
    var playbackCoordinator = null;
    var retiringPlaybacks = [];
    var PLAYBACK_RELEASE_TIMEOUT = 10000;
    var PLAYBACK_RELEASE_MESSAGE = 'Audio is still shutting down. Try again shortly; if it stays unavailable, restart Ratspeak. Your draft can still be sent.';
    var previewPlaybackState = 'idle';
    var draftPlaybackKey = '';
    var draftPlaybackSequence = 0;
    var DRAFT_PLAYBACK_PREFIX = '__voice_memo_draft__:';
    var pointerPressedRecord = false;
    // Record takes Send's place once a message goes; a second tap meant for Send must not start a recording.
    var RECORD_SETTLE_MS = 500;
    var recordShownAt = 0;
    var nativeMobilePlaybackByLease = Object.create(null);
    var pendingNativePlaybackStarts = 0;
    var earlyNativePlaybackEvents = Object.create(null);
    var START_FAILURE_MESSAGE = "Ratspeak couldn't start recording. Check microphone access and the selected input device, then try again.";
    var ICON_PLAY = '<path d="M8 5v14l11-7z"/>';
    var ICON_PAUSE = '<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>';

    function canonicalConversationHash(value) {
        if (window.RS && RS.conversationOwner && typeof RS.conversationOwner.canonicalHash === 'function') {
            return RS.conversationOwner.canonicalHash(value);
        }
        return String(value == null ? '' : value).trim().toLowerCase();
    }
    function conversationSnapshot() {
        if (window.RS && RS.conversationOwner && typeof RS.conversationOwner.snapshot === 'function') {
            return RS.conversationOwner.snapshot();
        }
        return { hash: canonicalConversationHash(window.lxmfActiveContact), epoch: 0, identityGeneration: 0 };
    }
    function conversationOwnerIsCurrent(owner) {
        if (window.RS && RS.conversationOwner && typeof RS.conversationOwner.isCurrent === 'function') {
            return RS.conversationOwner.isCurrent(owner);
        }
        return !!owner && canonicalConversationHash(owner.hash) === canonicalConversationHash(window.lxmfActiveContact);
    }
    function conversationIdentityIsCurrent(owner) {
        if (window.RS && RS.conversationOwner && typeof RS.conversationOwner.isIdentityCurrent === 'function') {
            return RS.conversationOwner.isIdentityCurrent(owner);
        }
        return conversationOwnerIsCurrent(owner);
    }
    function recorderOperationIsCurrent(generation, owner) {
        return generation === recordingGeneration && conversationOwnerIsCurrent(owner);
    }
    function recordingCommandArgs(extra) {
        var args = Object.assign({}, extra || {});
        if (recordingSessionId) args.session_id = recordingSessionId;
        return { args: args };
    }
    function recordingSessionFrom(result) {
        return String(result && (result.session_id || result.recording_session_id) || '');
    }

    function el(id) { return document.getElementById(id); }
    function esc(value) {
        if (typeof escapeHtml === 'function') return escapeHtml(String(value == null ? '' : value));
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }
    function formatDuration(ms) {
        var total = Math.max(0, Math.round(Number(ms || 0) / 1000));
        var minutes = Math.floor(total / 60);
        var seconds = total % 60;
        return minutes + ':' + String(seconds).padStart(2, '0');
    }
    function clampPlaybackFraction(value) {
        return Math.max(0, Math.min(1, Number(value) || 0));
    }
    function playbackPositionText(durationMs, fraction, state) {
        var clamped = clampPlaybackFraction(fraction);
        if (state === 'idle' && clamped === 0) return formatDuration(durationMs);
        return formatDuration(clamped * Math.max(0, Number(durationMs) || 0));
    }
    function playbackValueText(durationMs, fraction) {
        var duration = Math.max(0, Number(durationMs) || 0);
        return formatDuration(clampPlaybackFraction(fraction) * duration) + ' of ' + formatDuration(duration);
    }
    function isAudio(audio) {
        return Number(audio && audio.mode) === 0x10 || Number(audio && audio.mode) === 0x03;
    }
    function announce(text) {
        var node = el('voice-memo-announcer');
        if (!node) return;
        node.textContent = '';
        setTimeout(function() { node.textContent = text; }, 20);
    }
    function alertVoice(text) {
        var node = el('voice-memo-alert');
        if (!node) return;
        node.textContent = '';
        setTimeout(function() { node.textContent = text; }, 20);
    }
    function voiceHaptic(kind) {
        if (typeof window.haptic === 'function') {
            try { window.haptic(kind); } catch (_) {}
        }
    }
    function downsample(values, count) {
        values = Array.isArray(values) ? values : [];
        count = Math.max(1, count || BAR_COUNT);
        if (!values.length) {
            return Array.from({ length: count }, function(_, index) {
                return 34 + Math.round(20 * Math.sin((index + 1) * 0.72) + 12 * Math.sin(index * 0.21));
            });
        }
        var result = [];
        for (var i = 0; i < count; i++) {
            var start = Math.floor(i * values.length / count);
            var end = Math.max(start + 1, Math.floor((i + 1) * values.length / count));
            var peak = 0;
            for (var j = start; j < end && j < values.length; j++) peak = Math.max(peak, Number(values[j]) || 0);
            result.push(peak);
        }
        return result;
    }
    function waveformShape(values) {
        values = Array.isArray(values) ? values : [];
        var bars = values.length
            ? downsample(values, BAR_COUNT)
            : Array.from({ length: BAR_COUNT }, function() { return 0; });
        return bars.map(function(value) {
            var normalized = Math.max(0, Math.min(255, Number(value) || 0));
            var height = 4 + Math.round(normalized / 255 * 22);
            return height;
        });
    }
    function playbackWaveformHtml(values) {
        var shape = waveformShape(values);
        var bars = shape.map(function(height) {
            return '<span style="--voice-bar-height:' + height + 'px"></span>';
        }).join('');
        return '<span class="voice-memo-waveform-layer voice-memo-waveform-base" aria-hidden="true">' + bars + '</span>' +
            '<span class="voice-memo-waveform-layer voice-memo-waveform-played" aria-hidden="true">' + bars + '</span>';
    }
    function setPlaybackWaveformProgress(waveform, values, playedFraction) {
        if (!waveform) return;
        var shape = waveformShape(values);
        var signature = shape.join(',');
        if (waveform.dataset.voiceWaveformShape !== signature ||
            !waveform.querySelector('.voice-memo-waveform-played')) {
            waveform.innerHTML = playbackWaveformHtml(values);
            waveform.dataset.voiceWaveformShape = signature;
        }
        var fraction = clampPlaybackFraction(playedFraction);
        waveform.style.setProperty('--voice-playback-unplayed', ((1 - fraction) * 100) + '%');
        waveform.dataset.playbackProgress = String(fraction);
    }
    function renderRecorderWaveform(values, live) {
        var waveform = el('voice-memo-waveform');
        if (!waveform) return;
        var capturing = live === true || live === 'paused';
        if (!capturing) {
            waveform.classList.add('has-playback-progress');
            setPlaybackWaveformProgress(waveform, values, 0);
            return;
        }
        waveform.classList.remove('has-playback-progress');
        delete waveform.dataset.voiceWaveformShape;
        delete waveform.dataset.playbackProgress;
        waveform.style.removeProperty('--voice-playback-unplayed');

        // A recording is a right-edge timeline, not a decorative animation:
        // new signal enters on the right, previous samples move left, and only
        // captured samples receive the recording color.
        var recent = (Array.isArray(values) ? values : []).slice(-BAR_COUNT);
        var emptyCount = BAR_COUNT - recent.length;
        var slots = Array.from({ length: emptyCount }, function() { return null; }).concat(recent);
        waveform.innerHTML = slots.map(function(value, index) {
            if (value === null) {
                return '<span class="is-empty" style="--voice-bar-height:4px"></span>';
            }
            var height = 4 + Math.round(Math.max(0, Math.min(255, Number(value) || 0)) / 255 * 22);
            var classes = ['is-recorded'];
            if (live === true && index === slots.length - 1) classes.push('is-live');
            return '<span class="' + classes.join(' ') + '" style="--voice-bar-height:' + height + 'px"></span>';
        }).join('');
    }
    function setRecorderState(next) {
        recorderState = next;
        var recorder = el('lxmf-voice-recorder');
        var compose = el('lxmf-compose-bar');
        if (recorder) {
            recorder.dataset.state = next;
            recorder.hidden = next === 'idle';
            recorder.setAttribute('aria-busy', next === 'requesting_permission' || next === 'starting' || next === 'stopping' || next === 'sending' ? 'true' : 'false');
        }
        // With no conversation open, lxmf.js hides the whole composer.
        if (compose) compose.style.display = next === 'idle' ? '' : 'none';

        var reviewing = next === 'review' || next === 'sending';
        var capturing = next === 'recording' || next === 'paused';
        var busy = next === 'requesting_permission' || next === 'starting' || next === 'stopping' || next === 'sending';
        var liveDot = el('voice-memo-live-dot');
        var play = el('voice-memo-play-btn');
        var discard = el('voice-memo-discard-btn');
        var pauseButton = el('voice-memo-pause-btn');
        var stop = el('voice-memo-stop-btn');
        var send = el('voice-memo-send-btn');
        var status = el('voice-memo-inline-status');
        if (status) {
            if (next === 'requesting_permission') status.textContent = 'Waiting for microphone…';
            else if (next === 'starting') status.textContent = 'Starting recording…';
            else if (next === 'error') status.textContent = 'Couldn\'t start recording';
            else status.textContent = '';
        }
        if (liveDot) liveDot.hidden = !capturing;
        if (play) {
            play.hidden = !reviewing;
            play.disabled = next === 'sending';
        }
        if (discard) discard.disabled = next === 'sending';
        if (pauseButton) pauseButton.hidden = !capturing || (next === 'recording' && liveWaveform.length === 0);
        if (stop) {
            stop.hidden = reviewing || next === 'requesting_permission';
            stop.disabled = busy;
        }
        if (send) {
            send.hidden = !reviewing;
            send.disabled = next === 'sending';
        }
        if (next === 'idle') {
            var timer = el('voice-memo-timer');
            if (timer) timer.textContent = '0:00';
            liveWaveform = [];
            renderRecorderWaveform([], false);
        } else if (next === 'recording') {
            renderRecorderWaveform(liveWaveform, true);
        } else if (next === 'paused') {
            renderRecorderWaveform(liveWaveform, 'paused');
        }
        syncComposer();
    }
    function syncPauseButton() {
        var button = el('voice-memo-pause-btn');
        if (!button) return;
        var icon = button.querySelector('.voice-memo-state-icon');
        if (icon) icon.innerHTML = paused ? ICON_PLAY : ICON_PAUSE;
        button.setAttribute('aria-label', paused ? 'Resume voice message recording' : 'Pause voice message recording');
        button.title = paused ? 'Resume recording' : 'Pause recording';
    }
    function syncComposer() {
        var recordButton = el('voice-memo-record-btn');
        var sendButton = el('send-msg-btn');
        var input = el('lxmf-input');
        if (!recordButton || !sendButton) return;
        var hasText = !!(input && input.value.trim());
        var hasAttachment = typeof lxmfPendingFile !== 'undefined' && !!lxmfPendingFile;
        var canRecord = available && recorderState === 'idle' && !hasText && !hasAttachment;
        // One trailing slot: Record while the field is empty, Send once there is text or an attachment.
        if (canRecord && recordButton.hidden) recordShownAt = Date.now();
        recordButton.hidden = !canRecord;
        sendButton.hidden = canRecord;
        sendButton.disabled = !hasText && !hasAttachment;
    }
    function voiceCallOwnsAudio() {
        return typeof lxstVoiceState !== 'undefined' && !!(lxstVoiceState.active || lxstVoiceState.incoming);
    }
    function usesNativeVoiceMemoPlayback() {
        if (RS.isWeb && RS.isWeb()) return false;
        return (typeof isIOS === 'function' && isIOS()) ||
            (typeof isAndroid === 'function' && isAndroid());
    }
    function preparePlaybackInteraction() {
        if (voiceCallOwnsAudio()) {
            showToast('Finish the current call before playing a voice message.', 'toast-warning', 4200);
            return Promise.resolve(false);
        }
        // Mobile voice messages use the same proven native speaker layer as
        // LXST calls. Web Audio readiness is neither required nor evidence
        // that the platform output clock is advancing.
        if (usesNativeVoiceMemoPlayback()) return Promise.resolve(true);
        if (!window.RS || !RS.audioPlayback || typeof RS.audioPlayback.ensure !== 'function') {
            return Promise.resolve(true);
        }
        // Keep this call in the original tap/click task. WebKit can leave its
        // audio context interrupted after iOS releases the microphone session;
        // resuming here restores playback before native memo decoding completes.
        return RS.audioPlayback.ensure({ installUnlock: true }).then(function() {
            return true;
        }).catch(function(error) {
            window.RS.diag('warn', '[voice memo] playback unlock failed:', error);
            return true;
        });
    }
    function playWithAudioSession(audio) {
        return Promise.resolve(audio.play());
    }
    function updatePreviewPlaybackProgress(fraction) {
        var waveform = el('voice-memo-waveform');
        if (!waveform || !draft) return;
        waveform.classList.add('has-playback-progress');
        setPlaybackWaveformProgress(waveform, draft.waveform || [], fraction);
    }
    function isDraftPlaybackKey(key) {
        return String(key || '').indexOf(DRAFT_PLAYBACK_PREFIX) === 0;
    }
    function createDraftPlaybackKey(value) {
        var token = String(value && value.staging_token || '').trim();
        return DRAFT_PLAYBACK_PREFIX + (++draftPlaybackSequence) + (token ? ':' + token : '');
    }
    function stopAnyPlayback() {
        playbackGeneration += 1;
        if (playbackCoordinator && playbackCoordinator.watchdog) clearTimeout(playbackCoordinator.watchdog);
        if (activeAudio) {
            retirePlaybackAudio(activeAudio);
        }
        activeAudio = null;
        var previous = activeKey;
        activeKey = '';
        playbackCoordinator = null;
        if (isDraftPlaybackKey(previous) && previous === draftPlaybackKey) updatePreviewPlaybackProgress(0);
        else if (previous) updatePlayerProgress(previous, 0, false, 'idle');
        syncPreviewPlayButton(false, 'idle');
        return waitForPlaybackRetirement();
    }
    function dismissComposerForRecording() {
        var input = el('lxmf-input');
        if (window.RS && RS.composer && typeof RS.composer.dismissForReplacement === 'function') {
            return RS.composer.dismissForReplacement(input);
        }
        if (input && document.activeElement === input) input.blur();
        return Promise.resolve();
    }
    function startRecording() {
        if (recorderState !== 'idle' || !window.lxmfActiveContact) return Promise.resolve(false);
        if (voiceCallOwnsAudio()) {
            showToast('Finish the current call before recording a voice message.', 'toast-warning', 4200);
            return Promise.resolve(false);
        }
        var generation = ++recordingGeneration;
        var owner = conversationSnapshot();
        recordingOwner = owner;
        recordingTarget = canonicalConversationHash(owner.hash);
        recordingSessionId = '';
        setRecorderState('requesting_permission');
        return stopAnyPlayback().then(function(released) {
            if (!recorderOperationIsCurrent(generation, owner)) return false;
            if (!released) {
                recordingGeneration += 1;
                recordingTarget = '';
                recordingOwner = null;
                setRecorderState('idle');
                showToast(PLAYBACK_RELEASE_MESSAGE, 'toast-error', 6000);
                return false;
            }
            return dismissComposerForRecording();
        }).then(function() {
            if (!recorderOperationIsCurrent(generation, owner)) return false;
            return microphoneAccess();
        }).then(function(access) {
            if (!recorderOperationIsCurrent(generation, owner)) return false;
            if (!access || !access.granted) {
                recordingTarget = '';
                recordingOwner = null;
                showToast(microphoneDeniedMessage(), 'toast-warning', 5200);
                setRecorderState('idle');
                return false;
            }
            // The tap that brought up the system's prompt answered it; it
            // records nothing. The prompt took the window off screen, which
            // lets its host connection and audio device go, and a page still
            // hidden must never open a microphone. The next tap records.
            if (access.asked || document.hidden) {
                recordingTarget = '';
                recordingOwner = null;
                setRecorderState('idle');
                return false;
            }
            setRecorderState('starting');
            var startPromise = RS.invoke('voice_memo_start', { args: { dest_hash: recordingTarget } });
            recordingStartPromise = startPromise;
            return startPromise.then(function(result) {
                var sessionId = recordingSessionFrom(result);
                if (!sessionId) throw new Error('Recording session was not established');
                if (!recorderOperationIsCurrent(generation, owner)) {
                    if (recordingStartRetirement === startPromise) return false;
                    return RS.invoke('voice_memo_cancel', { args: { session_id: sessionId } }).catch(function() {}).then(function() { return false; });
                }
                recordingSessionId = sessionId;
                recordingMaxDuration = Number(result.max_duration_ms || 300000);
                draft = null;
                paused = false;
                liveWaveform = [];
                syncPauseButton();
                renderRecorderWaveform([], true);
                setRecorderState('recording');
                var timer = el('voice-memo-timer');
                if (timer) timer.textContent = formatDuration(0) + ' / ' + formatDuration(recordingMaxDuration);
                announce('Recording voice message. Maximum ' + (recordingMaxDuration >= 60000 ? Math.round(recordingMaxDuration / 60000) + ' minutes' : Math.round(recordingMaxDuration / 1000) + ' seconds') + '.');
                voiceHaptic('light');
                return true;
            }).catch(function(error) {
                if (generation !== recordingGeneration) return false;
                recordingTarget = '';
                recordingOwner = null;
                recordingSessionId = '';
                setRecorderState('idle');
                var audioBusy = error && error.code === 'conflict';
                showToast(audioBusy && error.message ? error.message : START_FAILURE_MESSAGE,
                    audioBusy ? 'toast-warning' : 'toast-error', 4500);
                return false;
            }).finally(function() {
                if (recordingStartPromise === startPromise) recordingStartPromise = null;
            });
        });
    }
    function microphoneAccess() {
        if (typeof RS.mediaPermissions.request === 'function') return RS.mediaPermissions.request({ audio: true });
        return RS.mediaPermissions.ensure({ audio: true }).then(function(granted) {
            return { granted: !!granted, asked: false };
        });
    }
    function microphoneDeniedMessage() {
        // On desktop Ratspeak Core's host records: macOS lists its helper, Windows asks of desktop apps.
        if (typeof isTauriDesktop === 'function' && isTauriDesktop()) {
            var agent = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
            if (/Windows/.test(agent)) {
                return 'Turn on Let desktop apps access your microphone in Settings › Privacy & security › Microphone to record voice messages.';
            }
            if (/Mac/.test(agent)) {
                return 'Turn on the microphone for Ratspeak Core Host in System Settings › Privacy & Security › Microphone to record voice messages.';
            }
            return 'Ratspeak Core could not use a microphone. Check your sound settings to record voice messages.';
        }
        return 'Turn on the microphone for Ratspeak in Settings to record voice messages.';
    }
    function togglePause() {
        if (recorderState !== 'recording' && recorderState !== 'paused') return;
        var nextPaused = !paused;
        var generation = recordingGeneration;
        var sessionId = recordingSessionId;
        RS.invoke('voice_memo_pause', recordingCommandArgs({ paused: nextPaused })).then(function() {
            if (generation !== recordingGeneration || sessionId !== recordingSessionId ||
                (recorderState !== 'recording' && recorderState !== 'paused')) return;
            paused = nextPaused;
            syncPauseButton();
            setRecorderState(paused ? 'paused' : 'recording');
            announce(paused ? 'Recording paused' : 'Recording resumed');
            voiceHaptic('light');
        }).catch(function(error) {
            if (generation === recordingGeneration && sessionId === recordingSessionId) {
                showToast((error && error.message) || 'Could not update the recording.', 'toast-error', 3500);
            }
        });
    }
    function stopRecording() {
        if (recorderState !== 'recording' && recorderState !== 'paused') return;
        setRecorderState('stopping');
        var generation = recordingGeneration;
        var sessionId = recordingSessionId;
        RS.invoke('voice_memo_stop', recordingCommandArgs()).then(function(result) {
            if (generation !== recordingGeneration || sessionId !== recordingSessionId) {
                var staleToken = result && String(result.staging_token || '');
                if (staleToken) RS.invoke('cancel_attachment_stage', { token: staleToken }).catch(function() {});
                return;
            }
            recordingSessionId = '';
            if (draftPlaybackKey) evictPlaybackKey(draftPlaybackKey);
            draft = result;
            draftPlaybackKey = createDraftPlaybackKey(result);
            paused = false;
            var timer = el('voice-memo-timer');
            if (timer) timer.textContent = formatDuration(result.duration_ms);
            renderRecorderWaveform(result.waveform || [], false);
            setRecorderState('review');
            announce('Voice message ready to review');
            voiceHaptic('medium');
        }).catch(function(error) {
            if (generation !== recordingGeneration) return;
            recordingSessionId = '';
            recordingTarget = '';
            recordingOwner = null;
            setRecorderState('idle');
            showToast((error && error.message) || 'Could not finish the voice message.', 'toast-error', 4200);
        });
    }
    function discardRecording(options) {
        if (recordingDiscardPromise) return recordingDiscardPromise;
        options = options || {};
        var generation = ++recordingGeneration;
        var sessionId = recordingSessionId;
        var pendingStart = recordingStartPromise;
        var wasCapturing = recorderState === 'recording' || recorderState === 'paused' || recorderState === 'starting' || recorderState === 'stopping';
        if (recorderState === 'review') setRecorderState('stopping');
        recordingSessionId = '';
        recordingSendAdmissionStarted = false;
        var playbackStopped = stopAnyPlayback();
        var stagedToken = draft && String(draft.staging_token || '');
        var retiringPlaybackKey = draftPlaybackKey;
        var request = stagedToken
            ? RS.invoke('cancel_attachment_stage', { token: stagedToken }).catch(function() {})
            : Promise.resolve();
        if (wasCapturing && sessionId) {
            request = RS.invoke('voice_memo_cancel', { args: { session_id: sessionId } }).catch(function() {});
        } else if (wasCapturing && pendingStart) {
            recordingStartRetirement = pendingStart;
            setRecorderState('stopping');
            request = pendingStart.then(function(result) {
                var retiringSessionId = recordingSessionFrom(result);
                if (!retiringSessionId) return false;
                return RS.invoke('voice_memo_cancel', { args: { session_id: retiringSessionId } }).catch(function() {});
            }).catch(function() {}).finally(function() {
                if (recordingStartRetirement === pendingStart) recordingStartRetirement = null;
            });
        }
        var discardPromise = Promise.all([playbackStopped, request]).then(function() {
            if (generation !== recordingGeneration) return;
            evictPlaybackKey(retiringPlaybackKey);
            if (draftPlaybackKey === retiringPlaybackKey) draftPlaybackKey = '';
            draft = null;
            paused = false;
            recordingTarget = '';
            recordingOwner = null;
            setRecorderState('idle');
            if (options.report !== false) {
                announce('Voice message discarded');
                voiceHaptic('light');
            }
        }).finally(function() {
            if (recordingDiscardPromise === discardPromise) recordingDiscardPromise = null;
        });
        recordingDiscardPromise = discardPromise;
        return discardPromise;
    }
    function sendDraft() {
        if (recorderState !== 'review' || !draft || typeof window.sendLxmfVoiceMemo !== 'function') return;
        if (!recordingTarget || !recordingOwner || !conversationOwnerIsCurrent(recordingOwner)) {
            showToast('Voice message discarded after changing conversations.', 'toast-warning', 4200);
            discardRecording();
            return;
        }
        var playbackStopped = stopAnyPlayback();
        var retiringPlaybackKey = draftPlaybackKey;
        Promise.resolve(playbackStopped).then(function() {
            evictPlaybackKey(retiringPlaybackKey);
        });
        var toSend = draft;
        var generation = recordingGeneration;
        var sendOwner = recordingOwner;
        recordingSendAdmissionStarted = false;
        setRecorderState('sending');
        Promise.resolve(window.sendLxmfVoiceMemo(toSend, recordingTarget, {
            owner: sendOwner,
            isCurrent: function() {
                return generation === recordingGeneration && conversationOwnerIsCurrent(sendOwner);
            },
            onAdmissionStart: function() {
                if (generation === recordingGeneration && conversationIdentityIsCurrent(sendOwner)) {
                    recordingSendAdmissionStarted = true;
                }
            },
        })).then(function(result) {
            if (generation !== recordingGeneration) return;
            draft = null;
            if (draftPlaybackKey === retiringPlaybackKey) draftPlaybackKey = '';
            recordingTarget = '';
            recordingOwner = null;
            recordingSendAdmissionStarted = false;
            setRecorderState('idle');
            announce(result && result.cancelled ? 'Voice message cancelled' : 'Voice message queued to send');
            voiceHaptic('medium');
        }).catch(function(error) {
            if (generation !== recordingGeneration) return;
            if (error && error.code === 'voice_retryable' && conversationOwnerIsCurrent(sendOwner)) {
                draft = toSend;
                draftPlaybackKey = createDraftPlaybackKey(toSend);
                recordingSendAdmissionStarted = false;
                renderRecorderWaveform(toSend.waveform || [], false);
                var timer = el('voice-memo-timer');
                if (timer) timer.textContent = formatDuration(toSend.duration_ms);
                setRecorderState('review');
                announce('Voice message not sent. Recording ready to retry.');
                showToast('Couldn\'t send. Your recording is ready to retry.', 'toast-warning', 4200);
                return;
            }
            draft = null;
            if (draftPlaybackKey === retiringPlaybackKey) draftPlaybackKey = '';
            recordingTarget = '';
            recordingOwner = null;
            recordingSendAdmissionStarted = false;
            setRecorderState('idle');
            var message = error && error.code === 'voice_send_uncertain' ? 'Send status unavailable. Check the conversation.' : 'Voice message wasn\'t sent. Record it again to retry.';
            alertVoice(message);
            showToast(message, 'toast-error', 4200);
        });
    }
    function retireAdmittedSendUi() {
        if (recorderState !== 'sending' || !recordingSendAdmissionStarted) return false;
        recordingGeneration += 1;
        draft = null;
        if (draftPlaybackKey) evictPlaybackKey(draftPlaybackKey);
        draftPlaybackKey = '';
        paused = false;
        recordingTarget = '';
        recordingOwner = null;
        recordingSessionId = '';
        recordingSendAdmissionStarted = false;
        setRecorderState('idle');
        return true;
    }
    function base64Bytes(base64) {
        var raw = atob(base64 || '');
        var bytes = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        return bytes;
    }
    function ensureMediaUrl(item) {
        if (!item.url) {
            item.url = URL.createObjectURL(new Blob([item.wavBytes], { type: item.mime || 'audio/wav' }));
            item.wavBytes = null;
        }
        return item.url;
    }
    function decodeDraftOrStored(source) {
        if (source.data_base64) {
            return RS.invoke('voice_memo_decode_data', { args: { data_base64: source.data_base64, audio_mode: source.audio_mode == null ? 0x10 : source.audio_mode } });
        }
        return RS.invoke('voice_memo_decode_stored', { args: { stored_name: source.stored_name } });
    }
    function touchPlaybackKey(key) {
        var index = playbackOrder.indexOf(key);
        if (index !== -1) playbackOrder.splice(index, 1);
        playbackOrder.push(key);
    }
    function evictPlaybackKey(key) {
        key = String(key || '');
        if (!key) return;
        if (playbackInFlightByKey[key]) retiredPlaybackKeys[key] = true;
        var item = playbackByKey[key];
        if (item) {
            playbackBytes = Math.max(0, playbackBytes - (item.bytes || 0));
            if (item.url) {
                try { URL.revokeObjectURL(item.url); } catch (_) {}
            }
            delete playbackByKey[key];
        }
        playbackOrder = playbackOrder.filter(function(candidate) { return candidate !== key; });
        if (!playbackInFlightByKey[key]) delete retiredPlaybackKeys[key];
    }
    function trimPlaybackCache() {
        while (playbackOrder.length > MAX_PLAYBACK_ITEMS || playbackBytes > MAX_PLAYBACK_BYTES) {
            var key = playbackOrder[0];
            if (key === activeKey && playbackOrder.length > 1) {
                playbackOrder.push(playbackOrder.shift());
                continue;
            }
            playbackOrder.shift();
            var item = playbackByKey[key];
            if (!item) continue;
            playbackBytes = Math.max(0, playbackBytes - (item.bytes || 0));
            if (item.url) {
                try { URL.revokeObjectURL(item.url); } catch (_) {}
            }
            delete playbackByKey[key];
            if (key === activeKey) stopAnyPlayback();
        }
    }
    function clearInactiveMediaCaches(clearDrafts, clearActive) {
        mediaCacheGeneration += 1;
        Object.keys(playbackByKey).forEach(function(key) {
            if (!clearActive && key === activeKey) return;
            var item = playbackByKey[key];
            if (item && item.url) {
                try { URL.revokeObjectURL(item.url); } catch (_) {}
            }
            delete playbackByKey[key];
        });
        playbackOrder = !clearActive && activeKey && playbackByKey[activeKey] ? [activeKey] : [];
        playbackBytes = !clearActive && activeKey && playbackByKey[activeKey] ? (playbackByKey[activeKey].bytes || 0) : 0;
        metadataByStoredName = Object.create(null);
        metadataOrder = [];
        playbackInFlightByKey = Object.create(null);
        if (clearDrafts) {
            draftByKey = Object.create(null);
            draftExpiryTokenByKey = Object.create(null);
        }
    }
    function ensurePlayback(key, source) {
        if (retiredPlaybackKeys[key]) {
            return Promise.reject(new Error('Voice message preview was retired'));
        }
        if (playbackByKey[key]) {
            touchPlaybackKey(key);
            return Promise.resolve(playbackByKey[key]);
        }
        if (playbackInFlightByKey[key]) return playbackInFlightByKey[key];
        if (usesNativeVoiceMemoPlayback()) {
            var nativeMetadata = source || {};
            var nativeItem = {
                nativeSource: {
                    data_base64: source && source.data_base64 || '',
                    stored_name: source && source.stored_name || '',
                    audio_mode: source && source.audio_mode != null ? source.audio_mode : 0x10,
                },
                duration_ms: Number(nativeMetadata.duration_ms || 0),
                waveform: nativeMetadata.waveform || [],
                bytes: 0,
                ui_state: 'idle',
                ui_fraction: 0,
            };
            playbackByKey[key] = nativeItem;
            touchPlaybackKey(key);
            trimPlaybackCache();
            return Promise.resolve(nativeItem);
        }
        var cacheGeneration = mediaCacheGeneration;
        var decode = decodeDraftOrStored(source).then(function(result) {
            if (cacheGeneration !== mediaCacheGeneration || retiredPlaybackKeys[key]) {
                throw new Error('Voice message decode was superseded');
            }
            var wavBytes = base64Bytes(result.data_base64);
            var item = {
                url: '',
                mime: result.mime || 'audio/wav',
                wavBytes: wavBytes,
                duration_ms: result.duration_ms,
                waveform: result.waveform || [],
                bytes: wavBytes.byteLength,
                ui_state: 'idle',
                ui_fraction: 0,
            };
            playbackByKey[key] = item;
            playbackBytes += item.bytes;
            touchPlaybackKey(key);
            trimPlaybackCache();
            return item;
        }).finally(function() {
            if (playbackInFlightByKey[key] === decode) delete playbackInFlightByKey[key];
            delete retiredPlaybackKeys[key];
        });
        playbackInFlightByKey[key] = decode;
        return decode;
    }
    function createEventedPlaybackHandle() {
        var listeners = Object.create(null);
        return {
            addEventListener: function(name, callback) {
                if (!listeners[name]) listeners[name] = [];
                listeners[name].push(callback);
            },
            _emit: function(name) {
                (listeners[name] || []).slice().forEach(function(callback) {
                    try { callback(); } catch (_) {}
                });
            },
        };
    }
    function onNativeMobilePlaybackEvent(data) {
        var leaseId = String(data && (data.lease_id || data.session_id) || '');
        var handle = leaseId && nativeMobilePlaybackByLease[leaseId];
        if (handle && typeof handle._nativeUpdate === 'function') {
            handle._nativeUpdate(data);
        } else if (leaseId && pendingNativePlaybackStarts &&
            ['playing', 'ended', 'error'].indexOf(data.state) !== -1) {
            // Native events and the invoke reply use independent IPC paths.
            // Keep only bounded status (never media) until the exact returned
            // lease can be installed. A short memo may already have ended.
            var previous = earlyNativePlaybackEvents[leaseId];
            if (previous && previous.state !== 'playing') return;
            earlyNativePlaybackEvents[leaseId] = {
                state: data.state, position_ms: data.position_ms, duration_ms: data.duration_ms,
            };
            var leases = Object.keys(earlyNativePlaybackEvents);
            if (leases.length > 16) delete earlyNativePlaybackEvents[leases[0]];
        }
    }
    function createNativeMobilePlayback(item) {
        var handle = createEventedPlaybackHandle();
        var source = item.nativeSource || {};
        var leaseId = '';
        var positionMs = 0;
        var seekRevision = 0;
        var leaseSeekRevision = 0;
        var desiredPlaying = false;
        var transition = Promise.resolve();
        handle.nativeVoiceMemo = true;
        handle.paused = true;
        handle.duration = Math.max(0, Number(item.duration_ms || 0) / 1000);

        function queueTransition(action) {
            transition = transition.catch(function() {}).then(action);
            return transition;
        }
        function stopLease() {
            if (!leaseId) return Promise.resolve(true);
            var stoppingLease = leaseId;
            var stoppingSeekRevision = leaseSeekRevision;
            delete nativeMobilePlaybackByLease[stoppingLease];
            leaseId = '';
            return RS.invoke('voice_memo_playback_session_stop', {
                args: { lease_id: stoppingLease },
            }).then(function(result) {
                if (stoppingSeekRevision === seekRevision && result &&
                    result.position_ms != null && Number.isFinite(Number(result.position_ms))) {
                    positionMs = Math.max(0, Number(result.position_ms));
                    handle._emit('timeupdate');
                }
                return true;
            }).catch(function(error) {
                if (!leaseId) {
                    leaseId = stoppingLease;
                    nativeMobilePlaybackByLease[stoppingLease] = handle;
                }
                throw error;
            });
        }
        function startLease() {
            if (!desiredPlaying) return false;
            if (handle.duration && positionMs >= handle.duration * 1000) positionMs = 0;
            var startingSeekRevision = seekRevision;
            var args = { position_ms: Math.max(0, Math.round(positionMs)), audio_mode: source.audio_mode == null ? 0x10 : source.audio_mode };
            if (source.data_base64) args.data_base64 = source.data_base64;
            else if (source.stored_name) args.stored_name = source.stored_name;
            else return Promise.reject(new Error('Voice message playback source is unavailable'));
            pendingNativePlaybackStarts += 1;
            return Promise.resolve().then(function() {
                return RS.invoke('voice_memo_playback_start', { args: args });
            }).then(function(result) {
                var startedLease = String(result && result.lease_id || '');
                if (!startedLease) throw new Error('Native voice message playback did not return a lease');
                leaseId = startedLease;
                leaseSeekRevision = startingSeekRevision;
                nativeMobilePlaybackByLease[startedLease] = handle;
                if (startingSeekRevision === seekRevision && result.position_ms != null) {
                    positionMs = Math.max(0, Number(result.position_ms));
                }
                if (Number(result.duration_ms) > 0) {
                    item.duration_ms = Number(result.duration_ms);
                    handle.duration = item.duration_ms / 1000;
                }
                if (Array.isArray(result.waveform) && result.waveform.length) {
                    item.waveform = result.waveform;
                }
                if (!desiredPlaying) return stopLease().then(function() { return false; });
                if (startingSeekRevision !== seekRevision) return stopLease().then(startLease);
                var early = earlyNativePlaybackEvents[startedLease];
                delete earlyNativePlaybackEvents[startedLease];
                if (early) handle._nativeUpdate(early);
                return true;
            }).finally(function() {
                pendingNativePlaybackStarts -= 1;
                if (!pendingNativePlaybackStarts) earlyNativePlaybackEvents = Object.create(null);
            });
        }
        handle.play = function() {
            desiredPlaying = true;
            return queueTransition(function() {
                return stopLease().then(startLease);
            });
        };
        handle.pause = function() {
            desiredPlaying = false;
            handle.paused = true;
            handle._emit('timeupdate');
            return queueTransition(stopLease).catch(function(error) {
                window.RS.diag('warn', '[voice memo] native playback release failed:', error);
                return false;
            });
        };
        handle._nativeUpdate = function(data) {
            // Progress from output that is being replaced cannot undo a newer seek.
            if (leaseSeekRevision !== seekRevision) return;
            positionMs = Math.max(0, Number(data && data.position_ms || positionMs));
            if (Number(data && data.duration_ms) > 0) {
                item.duration_ms = Number(data.duration_ms);
                handle.duration = item.duration_ms / 1000;
            }
            if (data && data.state === 'playing') {
                handle.paused = false;
                handle._emit('timeupdate');
            } else if (data && data.state === 'ended') {
                if (leaseId) delete nativeMobilePlaybackByLease[leaseId];
                leaseId = '';
                desiredPlaying = false;
                handle.paused = true;
                positionMs = Number(data.duration_ms || item.duration_ms || positionMs);
                handle._emit('timeupdate');
                handle._emit('ended');
            } else if (data && data.state === 'error') {
                if (leaseId) delete nativeMobilePlaybackByLease[leaseId];
                leaseId = '';
                desiredPlaying = false;
                handle.paused = true;
                handle._emit('timeupdate');
                handle._emit('error');
            }
        };
        Object.defineProperty(handle, 'currentTime', {
            get: function() { return positionMs / 1000; },
            set: function(value) {
                seekRevision += 1;
                positionMs = Math.max(0, Math.min(handle.duration || Infinity, Number(value) || 0)) * 1000;
                handle._emit('timeupdate');
                if (!leaseId) return;
                queueTransition(function() {
                    if (!leaseId || leaseSeekRevision === seekRevision) return true;
                    return stopLease().then(function() {
                        return desiredPlaying ? startLease() : true;
                    });
                }).catch(function(error) {
                    window.RS.diag('warn', '[voice memo] native playback seek failed:', error);
                });
            },
        });
        return Promise.resolve(handle);
    }
    function createMediaPlayback(item) {
        var audio = new Audio(ensureMediaUrl(item));
        audio.preload = 'auto';
        return Promise.resolve(audio);
    }
    function createPlayback(item) {
        if (usesNativeVoiceMemoPlayback()) return createNativeMobilePlayback(item);
        return createMediaPlayback(item);
    }
    function togglePreviewPlayback() {
        if (recorderState !== 'review' || !draft) return;
        if (previewPlaybackState === 'starting' || previewPlaybackState === 'recovering') return;
        var key = draftPlaybackKey;
        if (!key) {
            key = createDraftPlaybackKey(draft);
            draftPlaybackKey = key;
        }
        var ready = preparePlaybackInteraction();
        if (activeAudio && activeKey === key) {
            var coordinator = playbackCoordinator;
            var audio = activeAudio;
            ready.then(function(canPlay) {
                if (!canPlay || !playbackAttemptIsCurrent(coordinator, audio)) return;
                if (audio.paused) {
                    coordinator.recoveryCount = 0;
                    resumePlaybackAttempt(coordinator);
                } else {
                    coordinator.playingRequested = false;
                    audio.pause();
                    clearPlaybackWatchdog(coordinator);
                    setCoordinatorState(coordinator, 'paused');
                }
            });
            return;
        }
        var stopped = stopAnyPlayback();
        var generation = playbackGeneration;
        var previewDraft = draft;
        ready.then(function(canPlay) {
            if (!canPlay) return null;
            return stopped.then(function(released) {
                if (generation !== playbackGeneration || draft !== previewDraft || recorderState !== 'review') return null;
                if (!released) throw new Error(PLAYBACK_RELEASE_MESSAGE);
                return ensurePlayback(key, previewDraft);
            });
        }).then(function(item) {
            if (!item || generation !== playbackGeneration) return null;
            var coordinator = {
                generation: playbackGeneration,
                key: key,
                item: item,
                audio: null,
                watchdog: 0,
                progressProven: false,
                recoveryCount: 0,
                baseline: 0,
                preview: true,
            };
            playbackCoordinator = coordinator;
            return startPlaybackAttempt(coordinator);
        }).catch(function(error) {
            if (generation !== playbackGeneration) return;
            syncPreviewPlayButton(false, 'error');
            alertVoice((error && error.message) || 'Could not prepare voice message playback.');
            showToast((error && error.message) || 'Could not prepare voice message playback.', 'toast-error', 4000);
        });
    }
    function syncPreviewPlayButton(playing, state) {
        previewPlaybackState = state || (playing ? 'playing' : 'idle');
        var button = el('voice-memo-play-btn');
        if (!button) return;
        var icon = button.querySelector('.voice-memo-state-icon');
        if (icon) icon.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
        var busy = previewPlaybackState === 'starting' || previewPlaybackState === 'recovering';
        button.disabled = busy || recorderState === 'sending';
        button.dataset.playbackState = previewPlaybackState;
        button.setAttribute('aria-label', playing ? 'Pause voice message' :
            busy ? (previewPlaybackState === 'recovering' ? 'Restoring voice message playback' : 'Starting voice message playback') :
                previewPlaybackState === 'error' ? 'Try voice message preview again' :
                'Play voice message');
        button.title = playing ? 'Pause preview' : busy ? 'Preparing preview' :
            previewPlaybackState === 'error' ? 'Try preview again' : 'Play preview';
    }

    function renderAudio(audio, message) {
        if (!audio || typeof audio !== 'object') return '';
        var storedName = audio.stored_name || '';
        var key = storedName || audio.voice_memo_key || (message && message.id) || ('memo-' + Math.random());
        var metadata = (storedName && metadataByStoredName[storedName]) || draftByKey[key] || audio.voice_memo || null;
        var duration = metadata && metadata.duration_ms;
        var waveform = metadata && metadata.waveform;
        var unsupported = !isAudio(audio) || audio.supported === false;
        var disabled = unsupported || (!storedName && !draftByKey[key]);
        var loading = !unsupported && disabled;
        var playbackView = playbackByKey[key] || {};
        var initialFraction = clampPlaybackFraction(playbackView.ui_fraction);
        var initialState = unsupported ? 'error' : disabled ? 'loading' : playbackView.ui_state || 'idle';
        var statusText = unsupported ? 'Unsupported audio' : disabled ? 'Loading' :
            initialState === 'starting' ? 'Starting playback' :
            initialState === 'recovering' || initialState === 'stalled' ? 'Restoring playback' :
            initialState === 'error' ? 'Couldn\'t play' : '';
        return '<div class="voice-memo-player' + (loading ? ' is-loading' : '') + '" data-playback-state="' + initialState + '" data-voice-key="' + esc(key) + '" data-stored-name="' + esc(storedName) + '" data-audio-supported="' + (unsupported ? '0' : '1') + '">' +
            '<button class="ui-btn ui-btn--icon voice-memo-player-play" type="button" aria-label="Play voice message"' + (disabled ? ' disabled' : '') + '>' +
                '<svg class="voice-memo-player-icon" width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + ICON_PLAY + '</svg>' +
                '<span class="loading-spinner voice-memo-player-spinner" aria-hidden="true"></span>' +
            '</button>' +
            '<div class="voice-memo-player-waveform" role="slider" tabindex="-1" aria-disabled="true" aria-label="Voice message position" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(initialFraction * 100) + '" aria-valuetext="' + esc(playbackValueText(duration, initialFraction)) + '" style="--voice-playback-unplayed:' + ((1 - initialFraction) * 100) + '%" data-playback-progress="' + initialFraction + '">' + playbackWaveformHtml(waveform || playbackView.waveform || []) + '</div>' +
            '<span class="voice-memo-player-time">' + (duration ? playbackPositionText(duration, initialFraction, initialState) : unsupported ? '--:--' : 'Loading') + '</span>' +
            '<span class="voice-memo-player-status" role="status" aria-live="polite">' + statusText + '</span>' +
        '</div>';
    }
    function registerDraft(key, value) {
        if (!key || !value) return;
        draftByKey[key] = value;
        var token = ++draftExpirySequence;
        draftExpiryTokenByKey[key] = token;
        setTimeout(function() {
            if (draftExpiryTokenByKey[key] !== token) return;
            delete draftByKey[key];
            delete draftExpiryTokenByKey[key];
        }, 15 * 60 * 1000);
    }
    function sourceForPlayer(player) {
        var key = player.dataset.voiceKey || '';
        var storedName = player.dataset.storedName || '';
        var local = draftByKey[key];
        if (local) {
            return {
                data_base64: local.data_base64,
                audio_mode: local.audio_mode == null ? 0x10 : local.audio_mode,
                duration_ms: local.duration_ms,
                waveform: local.waveform || [],
            };
        }
        if (storedName) {
            var metadata = metadataByStoredName[storedName] || {};
            return {
                stored_name: storedName,
                duration_ms: metadata.duration_ms,
                waveform: metadata.waveform || [],
            };
        }
        return null;
    }
    function setPlayerState(player, state, statusText) {
        if (!player) return;
        player.dataset.playbackState = state;
        var playbackView = playbackByKey[player.dataset.voiceKey || ''];
        if (playbackView) playbackView.ui_state = state;
        player.classList.toggle('is-loading', state === 'loading');
        player.classList.toggle('is-error', state === 'error');
        var icon = player.querySelector('.voice-memo-player-icon');
        var button = player.querySelector('.voice-memo-player-play');
        var waveform = player.querySelector('.voice-memo-player-waveform');
        var status = player.querySelector('.voice-memo-player-status');
        var playing = state === 'playing';
        if (icon) icon.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
        if (button) {
            var label = playing ? 'Pause voice message' :
                state === 'ended' ? 'Replay voice message' :
                state === 'error' ? 'Try voice message again' :
                state === 'loading' ? 'Loading voice message' :
                state === 'starting' ? 'Starting playback' :
                state === 'recovering' || state === 'stalled' ? 'Restoring playback' :
                'Play voice message';
            button.setAttribute('aria-label', label);
            button.title = label;
            button.disabled = state === 'loading' || state === 'starting' || state === 'recovering' || state === 'stalled';
        }
        if (waveform) {
            var seekAvailable = (state === 'playing' || state === 'paused') &&
                activeAudio && activeKey === player.dataset.voiceKey && isFinite(activeAudio.duration);
            waveform.tabIndex = seekAvailable ? 0 : -1;
            waveform.setAttribute('aria-disabled', seekAvailable ? 'false' : 'true');
        }
        if (status) status.textContent = statusText || (
            state === 'loading' ? 'Loading' :
            state === 'starting' ? 'Starting playback' :
            state === 'recovering' || state === 'stalled' ? 'Restoring playback' :
            state === 'error' ? 'Couldn\'t play' : ''
        );
    }
    function setPlayerPlaying(player, playing) {
        setPlayerState(player, playing ? 'playing' : 'paused');
    }
    function currentPlayerForKey(key) {
        if (!key) return null;
        return document.querySelector('.voice-memo-player[data-voice-key="' + cssEscape(key) + '"]');
    }
    function rebindCoordinatorPlayer(coordinator) {
        if (!coordinator) return null;
        var current = currentPlayerForKey(coordinator.key);
        if (current) coordinator.player = current;
        return current;
    }
    function updatePlayerProgress(key, fraction, playing, explicitState) {
        var clamped = clampPlaybackFraction(fraction);
        var state = explicitState || (playing ? 'playing' : 'paused');
        var playbackView = playbackByKey[key];
        if (playbackView) {
            playbackView.ui_fraction = clamped;
            playbackView.ui_state = state;
        }
        var player = currentPlayerForKey(key);
        if (!player) return;
        var item = playbackView || metadataByStoredName[player.dataset.storedName] || draftByKey[key] || {};
        var waveform = player.querySelector('.voice-memo-player-waveform');
        if (waveform) {
            setPlaybackWaveformProgress(waveform, item.waveform || [], clamped);
            waveform.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));
            var durationMs = Number(item.duration_ms || 0);
            waveform.setAttribute('aria-valuetext', playbackValueText(durationMs, clamped));
        }
        var time = player.querySelector('.voice-memo-player-time');
        if (time) time.textContent = playbackPositionText(item.duration_ms, clamped, state);
        setPlayerState(player, state);
    }
    function cssEscape(value) {
        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value));
        return String(value).replace(/(["\\])/g, '\\$1');
    }
    function playbackAttemptIsCurrent(coordinator, audio) {
        return !!coordinator && playbackCoordinator === coordinator &&
            coordinator.generation === playbackGeneration && coordinator.audio === audio;
    }
    function clearPlaybackWatchdog(coordinator) {
        if (!coordinator || !coordinator.watchdog) return;
        clearTimeout(coordinator.watchdog);
        coordinator.watchdog = 0;
    }
    function releasePlaybackAttempt(coordinator) {
        clearPlaybackWatchdog(coordinator);
        if (coordinator && coordinator.audio) {
            coordinator.playingRequested = false;
            retirePlaybackAudio(coordinator.audio);
            return waitForPlaybackRetirement();
        }
        return Promise.resolve(true);
    }
    function retirePlaybackAudio(audio) {
        var entry = retiringPlaybacks.find(function(value) { return value.audio === audio; });
        if (entry && entry.pending) return entry.pending;
        if (!entry) {
            entry = { audio: audio, pending: null };
            retiringPlaybacks.push(entry);
        }
        var stopping;
        try { stopping = Promise.resolve(audio.pause()); }
        catch (error) { stopping = Promise.reject(error); }
        stopping = stopping.catch(function(error) {
            window.RS.diag('warn', '[voice memo] playback release failed:', error);
            return false;
        });
        entry.pending = stopping.then(function(released) {
            entry.pending = null;
            if (released !== false) {
                retiringPlaybacks = retiringPlaybacks.filter(function(value) { return value !== entry; });
            }
            // Failed stops retain the exact handle/lease for the next retry.
            return released !== false;
        });
        return entry.pending;
    }
    function waitForPlaybackRetirement() {
        // Bound the caller's wait, not the native ownership lifetime. A late
        // start/stop still owns its exact lease; no timeout admits new audio.
        var pending = retiringPlaybacks.slice().map(function(entry) {
            return entry.pending || retirePlaybackAudio(entry.audio);
        });
        if (!pending.length) return Promise.resolve(true);
        return new Promise(function(resolve) {
            var timer = setTimeout(function() { resolve(false); }, PLAYBACK_RELEASE_TIMEOUT);
            Promise.all(pending).then(function(results) {
                clearTimeout(timer);
                resolve(results.every(function(released) { return released !== false; }));
            });
        });
    }
    function setCoordinatorState(coordinator, state, message) {
        if (coordinator.preview) {
            syncPreviewPlayButton(state === 'playing', state);
        } else {
            rebindCoordinatorPlayer(coordinator);
            setPlayerState(coordinator.player, state, message);
        }
    }
    function coordinatorPosition(coordinator) {
        var duration = Number(coordinator.item.duration_ms || 0) / 1000;
        var position = Math.max(0, Number(coordinator.audio.currentTime) || 0);
        return duration > 0 ? Math.min(duration, position) : position;
    }
    function renderCoordinatorProgress(coordinator, position, state) {
        var duration = Number(coordinator.item.duration_ms || 0) / 1000;
        var fraction = duration > 0 ? clampPlaybackFraction(position / duration) : 0;
        if (coordinator.preview) {
            updatePreviewPlaybackProgress(fraction);
            var timer = el('voice-memo-timer');
            if (timer) timer.textContent = formatDuration(position * 1000);
            setCoordinatorState(coordinator, state);
        } else {
            rebindCoordinatorPlayer(coordinator);
            updatePlayerProgress(coordinator.key, fraction, state === 'playing', state);
        }
    }
    function finishPlaybackCoordinator(coordinator) {
        if (!playbackAttemptIsCurrent(coordinator, coordinator.audio)) return;
        renderCoordinatorProgress(coordinator, Number(coordinator.item.duration_ms || 0) / 1000, 'ended');
        activeAudio = null;
        activeKey = '';
        playbackCoordinator = null;
        releasePlaybackAttempt(coordinator);
    }
    function failPlaybackCoordinator(coordinator, message) {
        if (!coordinator || playbackCoordinator !== coordinator) return;
        if (playbackByKey[coordinator.key]) playbackByKey[coordinator.key].ui_state = 'error';
        setCoordinatorState(coordinator, 'error', message || 'Couldn\'t play');
        activeAudio = null;
        activeKey = '';
        playbackCoordinator = null;
        releasePlaybackAttempt(coordinator);
        if (coordinator.preview) {
            alertVoice('Could not play the preview. Try again.');
            showToast('Could not play the preview. Try again.', 'toast-error', 3500);
        }
    }
    function armPlaybackWatchdog(coordinator, audio) {
        clearPlaybackWatchdog(coordinator);
        coordinator.watchdog = setTimeout(function() {
            if (!playbackAttemptIsCurrent(coordinator, audio) || !coordinator.playingRequested) return;
            // No start reply means there is no known lease to safely replace.
            // Fail visibly and retire it when the pending command settles.
            if (coordinator.startPending || coordinator.recoveryCount >= 1) {
                failPlaybackCoordinator(coordinator, 'Couldn\'t play. Try again.');
                return;
            }
            coordinator.recoveryCount += 1;
            coordinator.resumePosition = coordinatorPosition(coordinator);
            setCoordinatorState(coordinator, 'recovering', 'Restoring playback');
            releasePlaybackAttempt(coordinator).then(function(released) {
                if (!playbackAttemptIsCurrent(coordinator, audio)) return;
                if (released === false) {
                    failPlaybackCoordinator(coordinator, 'Audio is still shutting down. Restart Ratspeak if it stays unavailable.');
                    if (coordinator.preview) {
                        alertVoice(PLAYBACK_RELEASE_MESSAGE);
                        showToast(PLAYBACK_RELEASE_MESSAGE, 'toast-error', 6000);
                    }
                    return;
                }
                startPlaybackAttempt(coordinator).catch(function() {
                    failPlaybackCoordinator(coordinator, 'Couldn\'t play');
                });
            });
        }, coordinator.startPending ? 10000 :
            (window.RS && RS.config && RS.config.VOICE_PLAYBACK_START_TIMEOUT) || 2000);
    }
    function attachPlaybackEvents(coordinator, audio) {
        audio.addEventListener('timeupdate', function() {
            if (!playbackAttemptIsCurrent(coordinator, audio)) return;
            var position = coordinatorPosition(coordinator);
            if (!coordinator.playingRequested || audio.paused) {
                var state = coordinator.preview ? previewPlaybackState : coordinator.item.ui_state;
                // Paused seeks still update position, but are not playback
                // progress. Teardown ticks must not overwrite recovery/error.
                if (!coordinator.playingRequested && audio.paused && state === 'paused') {
                    renderCoordinatorProgress(coordinator, position, 'paused');
                }
                return;
            }
            if (position < coordinator.baseline) {
                // Seeking backwards must rebase the progress deadline, not
                // wait until the old position is reached again.
                coordinator.baseline = position;
                if (coordinator.progressProven) renderCoordinatorProgress(coordinator, position, 'playing');
                armPlaybackWatchdog(coordinator, audio);
            }
            if (position > coordinator.baseline + 0.02) {
                coordinator.baseline = position;
                coordinator.progressProven = true;
                renderCoordinatorProgress(coordinator, position, 'playing');
                // Progress keeps extending one bounded liveness deadline. A
                // single early tick is not proof the rest of the memo played.
                armPlaybackWatchdog(coordinator, audio);
            }
            var duration = Number(coordinator.item.duration_ms || 0) / 1000;
            if (coordinator.progressProven && duration > 0 && position >= duration) {
                finishPlaybackCoordinator(coordinator);
            }
        });
        audio.addEventListener('ended', function() {
            if (!playbackAttemptIsCurrent(coordinator, audio)) return;
            finishPlaybackCoordinator(coordinator);
        });
        audio.addEventListener('error', function() {
            if (!playbackAttemptIsCurrent(coordinator, audio)) return;
            failPlaybackCoordinator(coordinator, 'Couldn\'t play');
        });
    }
    function startPlaybackAttempt(coordinator) {
        if (!coordinator || coordinator.generation !== playbackGeneration) return Promise.resolve(false);
        return createPlayback(coordinator.item).then(function(audio) {
            if (coordinator.generation !== playbackGeneration) return false;
            if (!coordinator.preview && !rebindCoordinatorPlayer(coordinator)) {
                try { audio.pause(); } catch (_) {}
                return false;
            }
            coordinator.audio = audio;
            if (coordinator.resumePosition) audio.currentTime = coordinator.resumePosition;
            activeAudio = audio;
            activeKey = coordinator.key;
            attachPlaybackEvents(coordinator, audio);
            return resumePlaybackAttempt(coordinator);
        });
    }
    function resumePlaybackAttempt(coordinator) {
        var audio = coordinator.audio;
        coordinator.progressProven = false;
        coordinator.baseline = coordinatorPosition(coordinator);
        coordinator.playingRequested = true;
        coordinator.startPending = true;
        renderCoordinatorProgress(coordinator, coordinator.baseline,
            coordinator.recoveryCount ? 'recovering' : 'starting');
        armPlaybackWatchdog(coordinator, audio);
        return playWithAudioSession(audio).then(function() {
            if (!playbackAttemptIsCurrent(coordinator, audio)) return false;
            coordinator.startPending = false;
            armPlaybackWatchdog(coordinator, audio);
            return true;
        }).catch(function(error) {
            if (!playbackAttemptIsCurrent(coordinator, audio)) return false;
            failPlaybackCoordinator(coordinator, 'Couldn\'t play');
            window.RS.diag('warn', '[voice memo] playback failed:', error);
            return false;
        });
    }
    function togglePlayer(player) {
        var key = player.dataset.voiceKey || '';
        var source = sourceForPlayer(player);
        if (!source || !key) return;
        var ready = preparePlaybackInteraction();
        if (activeAudio && activeKey === key && playbackCoordinator) {
            var coordinator = playbackCoordinator;
            var audio = activeAudio;
            ready.then(function(canPlay) {
                if (!canPlay || !playbackAttemptIsCurrent(coordinator, audio)) return;
                var currentPlayer = rebindCoordinatorPlayer(coordinator);
                if (!currentPlayer) return;
                if (audio.paused) {
                    coordinator.recoveryCount = 0;
                    resumePlaybackAttempt(coordinator);
                } else {
                    coordinator.playingRequested = false;
                    audio.pause();
                    clearPlaybackWatchdog(coordinator);
                    setPlayerState(currentPlayer, 'paused');
                }
            });
            return;
        }
        var stopped = stopAnyPlayback();
        var generation = playbackGeneration;
        setPlayerState(player, 'loading');
        ready.then(function(canPlay) {
            if (!canPlay) return null;
            return stopped.then(function(released) {
                if (generation !== playbackGeneration) return null;
                if (!released) throw new Error(PLAYBACK_RELEASE_MESSAGE);
                return ensurePlayback(key, source);
            });
        }).then(function(item) {
            if (!item || generation !== playbackGeneration) return null;
            var currentPlayer = currentPlayerForKey(key);
            if (!currentPlayer) return null;
            var time = currentPlayer.querySelector('.voice-memo-player-time');
            if (time) time.textContent = formatDuration(item.duration_ms);
            playbackCoordinator = {
                generation: generation,
                key: key,
                item: item,
                player: currentPlayer,
                audio: null,
                watchdog: 0,
                progressProven: false,
                recoveryCount: 0,
                baseline: 0,
            };
            return startPlaybackAttempt(playbackCoordinator);
        }).catch(function(error) {
            if (generation !== playbackGeneration) return;
            var currentPlayer = currentPlayerForKey(key);
            var currentCoordinator = playbackCoordinator && playbackCoordinator.generation === generation &&
                playbackCoordinator.key === key ? playbackCoordinator : null;
            if (!currentCoordinator) {
                setPlayerState(currentPlayer, 'error', error && error.message || 'Voice message unavailable');
                window.RS.diag('warn', '[voice memo] decode failed:', error);
            } else {
                failPlaybackCoordinator(currentCoordinator, 'Couldn\'t play');
                window.RS.diag('warn', '[voice memo] playback failed:', error);
            }
        });
    }
    function seekPlayer(player, fraction) {
        var key = player.dataset.voiceKey || '';
        if (!activeAudio || activeKey !== key || !isFinite(activeAudio.duration)) return;
        activeAudio.currentTime = Math.max(0, Math.min(1, fraction)) * activeAudio.duration;
    }
    function restorePlayerPlaybackView(player, playbackView) {
        if (!player || !playbackView) return;
        var key = player.dataset.voiceKey || '';
        if (playbackCoordinator && playbackCoordinator.key === key) {
            playbackCoordinator.player = player;
        }
        var restoredFraction = clampPlaybackFraction(playbackView.ui_fraction);
        var restoredWaveform = player.querySelector('.voice-memo-player-waveform');
        setPlaybackWaveformProgress(
            restoredWaveform,
            playbackView.waveform || [],
            restoredFraction,
        );
        setPlayerState(player, playbackView.ui_state || 'idle');
        if (restoredWaveform) {
            restoredWaveform.setAttribute(
                'aria-valuenow',
                String(Math.round(restoredFraction * 100)),
            );
            restoredWaveform.setAttribute(
                'aria-valuetext',
                playbackValueText(playbackView.duration_ms, restoredFraction),
            );
        }
        var restoredTime = player.querySelector('.voice-memo-player-time');
        if (restoredTime) {
            restoredTime.textContent = playbackPositionText(
                playbackView.duration_ms,
                restoredFraction,
                playbackView.ui_state || 'idle',
            );
        }
    }
    function hydrateMetadata(player) {
        var storedName = player.dataset.storedName || '';
        if (!storedName || metadataByStoredName[storedName]) return;
        var cacheGeneration = mediaCacheGeneration;
        RS.invoke('voice_memo_inspect_stored', { args: { stored_name: storedName } }).then(function(metadata) {
            if (cacheGeneration !== mediaCacheGeneration) return;
            metadataByStoredName[storedName] = metadata;
            var orderIndex = metadataOrder.indexOf(storedName);
            if (orderIndex !== -1) metadataOrder.splice(orderIndex, 1);
            metadataOrder.push(storedName);
            while (metadataOrder.length > MAX_METADATA_ITEMS) {
                delete metadataByStoredName[metadataOrder.shift()];
            }
            var current = document.querySelector('.voice-memo-player[data-stored-name="' + cssEscape(storedName) + '"]');
            if (!current) return;
            var waveform = current.querySelector('.voice-memo-player-waveform');
            var time = current.querySelector('.voice-memo-player-time');
            var play = current.querySelector('.voice-memo-player-play');
            var playbackView = playbackByKey[current.dataset.voiceKey || ''];
            if (playbackView) {
                playbackView.duration_ms = Number(metadata.duration_ms || playbackView.duration_ms || 0);
                if (Array.isArray(metadata.waveform) && metadata.waveform.length) {
                    playbackView.waveform = metadata.waveform;
                }
                if (play) play.disabled = false;
                restorePlayerPlaybackView(current, playbackView);
                return;
            }
            if (waveform) {
                setPlaybackWaveformProgress(waveform, metadata.waveform || [], 0);
                waveform.tabIndex = -1;
                waveform.setAttribute('aria-disabled', 'true');
                waveform.setAttribute('aria-valuetext', '0:00 of ' + formatDuration(metadata.duration_ms));
            }
            if (time) time.textContent = formatDuration(metadata.duration_ms);
            if (play) play.disabled = false;
            setPlayerState(current, 'idle');
        }).catch(function() {
            if (cacheGeneration !== mediaCacheGeneration) return;
            var current = document.querySelector('.voice-memo-player[data-stored-name="' + cssEscape(storedName) + '"]');
            if (!current || playbackByKey[current.dataset.voiceKey || '']) return;
            setPlayerState(current, 'error', 'Voice message unavailable');
        });
    }
    function hydratePlayers(container) {
        if (!container) return;
        container.querySelectorAll('.voice-memo-player').forEach(function(player) {
            if (player.dataset.voiceBound === '1') return;
            player.dataset.voiceBound = '1';
            if (player.dataset.audioSupported === '0') return;
            var key = player.dataset.voiceKey || '';
            var playbackView = playbackByKey[key];
            if (playbackView) {
                restorePlayerPlaybackView(player, playbackView);
            }
            hydrateMetadata(player);
            var play = player.querySelector('.voice-memo-player-play');
            var waveform = player.querySelector('.voice-memo-player-waveform');
            if (play) play.addEventListener('click', function() { togglePlayer(player); });
            if (waveform) {
                function seekFromEvent(event) {
                    if (waveform.getAttribute('aria-disabled') === 'true') return;
                    var rect = waveform.getBoundingClientRect();
                    if (!rect.width) return;
                    seekPlayer(player, (event.clientX - rect.left) / rect.width);
                }
                waveform.addEventListener('click', seekFromEvent);
                waveform.addEventListener('keydown', function(event) {
                    if (!activeAudio || activeKey !== player.dataset.voiceKey) return;
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                        event.preventDefault();
                        activeAudio.currentTime = Math.max(0, Math.min(activeAudio.duration, activeAudio.currentTime + (event.key === 'ArrowRight' ? 5 : -5)));
                    } else if (event.key === 'Home' || event.key === 'End') {
                        event.preventDefault();
                        activeAudio.currentTime = event.key === 'Home' ? 0 : activeAudio.duration;
                    }
                });
            }
        });
    }
    function onRecordingEvent(data) {
        if (!data || recorderState === 'idle' || recorderState === 'review') return;
        var eventSessionId = String(data.session_id || data.recording_session_id || '');
        if (!eventSessionId || !recordingSessionId || eventSessionId !== recordingSessionId) return;
        // Stop is a monotonic, command-owned boundary. Android can deliver
        // already-queued recording/paused/idle events while the native stop
        // call is encoding and staging the final memo. Letting those events
        // move the UI backwards clears the exact session before the valid
        // stop result arrives, making the finished draft look stale.
        if (recorderState === 'stopping') return;
        if (data.state === 'recording') {
            paused = false;
            recorderState = 'recording';
            if (typeof data.level === 'number') {
                liveWaveform.push(data.level);
                if (liveWaveform.length > 240) liveWaveform.shift();
                renderRecorderWaveform(liveWaveform, true);
            }
            setRecorderState('recording');
        } else if (data.state === 'paused') {
            paused = true;
            recorderState = 'paused';
            setRecorderState('paused');
        } else if (data.state === 'limit') {
            stopRecording();
            announce('Maximum voice message length reached');
        } else if (data.state === 'error') {
            showToast(data.message || 'Voice message recording stopped.', 'toast-error', 4200);
            discardRecording();
            return;
        } else if (data.state === 'idle' && recorderState !== 'stopping') {
            draft = null;
            paused = false;
            recordingTarget = '';
            recordingOwner = null;
            recordingSessionId = '';
            setRecorderState('idle');
            return;
        }
        var timer = el('voice-memo-timer');
        if (timer && typeof data.duration_ms === 'number') timer.textContent = formatDuration(data.duration_ms) + ' / ' + formatDuration(recordingMaxDuration);
        var recorder = el('lxmf-voice-recorder');
        if (recorder && (data.state === 'recording' || data.state === 'paused')) recorder.dataset.state = data.state;
        syncPauseButton();
    }

    // Asked at load and again by the app bootstrap each time the host
    // becomes ready, since a load before it (first launch) cannot answer.
    function probeAvailability(onStatus) {
        if (RS.isWeb && RS.isWeb()) {
            available = false;
            syncComposer();
            return Promise.resolve();
        }
        return RS.invoke('voice_memo_status').then(function(status) {
            available = true;
            if (onStatus) onStatus(status);
            syncComposer();
        }).catch(function() {
            available = false;
            syncComposer();
        });
    }
    function init() {
        var record = el('voice-memo-record-btn');
        var pauseButton = el('voice-memo-pause-btn');
        var stop = el('voice-memo-stop-btn');
        var discard = el('voice-memo-discard-btn');
        var send = el('voice-memo-send-btn');
        var preview = el('voice-memo-play-btn');
        var input = el('lxmf-input');
        if (record) {
            // Starting on pointer-down makes touch-and-hold feel immediate;
            // keyboard activation still uses click for accessibility.
            // The click after a press belongs to that press, even one ignored for landing too soon.
            record.addEventListener('pointerdown', function(event) {
                if (event.button !== undefined && event.button !== 0) return;
                pointerPressedRecord = true;
                if (Date.now() - recordShownAt >= RECORD_SETTLE_MS) startRecording();
            });
            record.addEventListener('click', function() {
                if (pointerPressedRecord) {
                    pointerPressedRecord = false;
                    return;
                }
                if (Date.now() - recordShownAt >= RECORD_SETTLE_MS) startRecording();
            });
            record.addEventListener('pointercancel', function() {
                pointerPressedRecord = false;
            });
        }
        if (pauseButton) pauseButton.addEventListener('click', togglePause);
        if (stop) stop.addEventListener('click', stopRecording);
        if (discard) discard.addEventListener('click', discardRecording);
        if (send) send.addEventListener('click', sendDraft);
        if (preview) preview.addEventListener('click', togglePreviewPlayback);
        if (input) input.addEventListener('input', syncComposer);
        document.addEventListener('visibilitychange', function() {
            if (document.hidden) stopAnyPlayback();
            if (document.hidden && recorderState !== 'idle') {
                if (retireAdmittedSendUi()) return;
                // Android's permission sheet hides the page; its answer
                // returns the composer to rest without a word.
                var permissionOnly = recorderState === 'requesting_permission' &&
                    !recordingSessionId && !recordingStartPromise && !draft;
                if (permissionOnly) return;
                showToast('Voice message discarded while Ratspeak was in the background.', 'toast-warning', 4200);
                alertVoice('Voice message discarded while Ratspeak was in the background');
                discardRecording({ report: true });
            }
        });
        window.addEventListener('pagehide', function() {
            stopAnyPlayback();
            if (recorderState !== 'idle' && !retireAdmittedSendUi()) discardRecording();
        });
        renderRecorderWaveform([], false);
        syncComposer();
        probeAvailability(function(status) {
            if (status && status.state && status.state !== 'idle') {
                // A WebView reload must never leave an unseen microphone live.
                if (status.session_id) {
                    RS.invoke('voice_memo_cancel', { args: { session_id: status.session_id } }).catch(function() {});
                }
            }
        });
        RS.listen('voice_memo_recording', onRecordingEvent).catch(function() {});
        if (usesNativeVoiceMemoPlayback()) {
            RS.listen('voice_memo_playback', onNativeMobilePlaybackEvent).catch(function() {});
        }
    }

    function onConversationChanged(hash, reason) {
        stopAnyPlayback();
        if (reason === 'identity_replaced') clearInactiveMediaCaches(true);
        if (!recordingTarget || recorderState === 'idle') return;
        if (canonicalConversationHash(recordingTarget) === canonicalConversationHash(hash) &&
            recordingOwner && conversationOwnerIsCurrent(recordingOwner)) return;
        if (retireAdmittedSendUi()) return;
        var message = reason === 'left_conversation'
            ? 'Voice message discarded after leaving the conversation.'
            : reason === 'identity_replaced'
                ? 'Voice message discarded after changing identities.'
                : 'Voice message discarded after changing conversations.';
        showToast(message, 'toast-warning', 3600);
        discardRecording();
    }

    function cancelForCall() {
        return stopAnyPlayback().then(function() {
            if (recorderState === 'idle') {
                return false;
            }
            if (retireAdmittedSendUi()) return false;
            return discardRecording().then(function() { return true; });
        }).then(function(hadRecorder) {
            if (hadRecorder === false) return;
            alertVoice('Voice message discarded for the call');
        });
    }

    // Only the recording the network service released; a late event for an
    // earlier one leaves the current recording alone.
    function handleAudioInterruption(sessionToken) {
        if (!sessionToken || sessionToken !== recordingSessionId) return Promise.resolve();
        return stopAnyPlayback().then(function() {
            if (recorderState === 'idle' || sessionToken !== recordingSessionId) {
                return;
            }
            if (retireAdmittedSendUi()) return;
            showToast('Recording stopped because another app needed audio.', 'toast-warning', 4200);
            alertVoice('Recording stopped because another app needed audio');
            return discardRecording();
        });
    }

    window.RS = window.RS || {};
    RS.voiceMemos = {
        hasPendingRecording: function() { return recorderState !== 'idle'; },
        isAudio: isAudio,
        renderAudio: renderAudio,
        registerDraft: registerDraft,
        hydratePlayers: hydratePlayers,
        syncComposer: syncComposer,
        refreshAvailability: function() { return probeAvailability(); },
        discard: discardRecording,
        stopPlayback: stopAnyPlayback,
        formatDuration: formatDuration,
        onConversationChanged: onConversationChanged,
        cancelForCall: cancelForCall,
        handleAudioInterruption: handleAudioInterruption,
        releaseInactiveMedia: function(critical) {
            if (critical) stopAnyPlayback();
            clearInactiveMediaCaches(false, !!critical);
        },
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
