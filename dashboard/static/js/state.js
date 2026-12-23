function isCompactLayout() {
    var breakpoint = window.RS && window.RS.config ? window.RS.config.MOBILE_BREAKPOINT : 768;
    return window.innerWidth <= breakpoint;
}

// Custom properties keep env() unresolved, so read the insets back as padding.
var _safeAreaProbe = null;
function safeAreaInsets() {
    if (!_safeAreaProbe) {
        _safeAreaProbe = document.createElement('div');
        _safeAreaProbe.setAttribute('aria-hidden', 'true');
        _safeAreaProbe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;' +
            'padding:var(--sat) var(--sar) var(--sab) var(--sal)';
        document.documentElement.appendChild(_safeAreaProbe);
    }
    var s = window.getComputedStyle(_safeAreaProbe);
    return {
        top: parseFloat(s.paddingTop) || 0,
        right: parseFloat(s.paddingRight) || 0,
        bottom: parseFloat(s.paddingBottom) || 0,
        left: parseFloat(s.paddingLeft) || 0,
    };
}

function isTouchDevice() {
    return window.__RATSPEAK_MOBILE__ === true || navigator.maxTouchPoints > 0;
}

// Legacy interaction predicate. Layout decisions should use
// isCompactLayout(); gesture and soft-keyboard decisions use isMobile().
function isMobile() {
    var breakpoint = window.RS && window.RS.config ? window.RS.config.MOBILE_TOUCH_BREAKPOINT : 1024;
    return isTouchDevice() && window.innerWidth <= breakpoint;
}

// Tauri injects __RATSPEAK_MOBILE__ / __RATSPEAK_DESKTOP__ globals.
// userAgent regex covers plain-browser access (ratspeak.org dev).
function isIOS() {
    if (window.__RATSPEAK_DESKTOP__) return false;
    if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return true;
    // iPadOS 13+ reports as desktop Safari — detect via touch + Mac platform.
    return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

function isAndroid() {
    if (window.__RATSPEAK_DESKTOP__) return false;
    return /Android/.test(navigator.userAgent);
}

function isTauriMobile() { return window.__RATSPEAK_MOBILE__ === true; }
function isTauriDesktop() { return window.__RATSPEAK_DESKTOP__ === true; }
function hasAndroidBridge() {
    return isTauriMobile() && typeof window.RatspeakAndroid !== 'undefined';
}

// Global gesture and routing handlers early-return on this while the host
// gate covers the window (Ratspeak Core is not ready, or moving its data).
function _isHostGated() {
    var b = document.body;
    return !!b && (b.classList.contains('host-gated') || b.classList.contains('migrating-active'));
}

window.RS = window.RS || {};

window.RS.isWeb = function() { return !!(RS.connection && RS.connection.kind === 'web'); };
window.RS.supports = function(name) { return !RS.isWeb() || RS.connection.supports(name); };
window.RS.privateStorage = (RS.connection && RS.connection.privateStorage) || {
    getItem: function(key) { try { return localStorage.getItem(key); } catch (_) { return null; } },
    setItem: function(key, value) { try { localStorage.setItem(key, value); } catch (_) {} },
    removeItem: function(key) { try { localStorage.removeItem(key); } catch (_) {} },
    clear: function() {
        try {
            for (var i = localStorage.length - 1; i >= 0; i--) {
                var key = localStorage.key(i);
                if (key && (key.indexOf('ratspeak_identity_') === 0 || key.indexOf('ratspeak_drafts_') === 0)) localStorage.removeItem(key);
            }
        } catch (_) {}
    }
};

window.RS.diag = function(level) {
    if (window.__RATSPEAK_DIAGNOSTICS__ !== true) return;
    var c = window.console;
    if (!c) return;
    var fn = c[level] || c.log;
    if (typeof fn !== 'function') return;
    var args = Array.prototype.slice.call(arguments, 1);
    try { fn.apply(c, args); } catch (_) {}
};

// Shared relative-time formatter (events, health, games). Seconds in;
// falsy/NaN timestamps render '' (missing data, e.g. BLE connected_at).
window.RS.relativeTimeFrom = function(nowSec, thenSec) {
    if (!thenSec) return '';
    var diff = Math.floor(nowSec - thenSec);
    if (diff < 5) return 'just now';
    if (diff < 60) return diff + 's ago';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    return Math.floor(diff / 86400) + 'd ago';
};

window.RS.relativeTime = function(epochSeconds) {
    return window.RS.relativeTimeFrom(Date.now() / 1000, epochSeconds);
};

// Connection bridge: web bundles supply RS.connection; native uses Tauri.
// Resolves with the command return value; rejects with
// an Error whose `.code` is the AppError code (snake_case). The window answers
// the commands below itself; every other name is forwarded to Ratspeak
// Network, whose host registry decides what may run.
var _RS_LOCAL_COMMANDS = Object.freeze([
    'agreement_state',
    'accept_agreement',
    'app_info',
    'host_state',
    'host_reconnect',
    'host_continue_offline',
    'core_turn_on',
    'quit_old_app',
    'set_native_theme',
    'set_unread_badge',
    'set_window_decorations',
    'open_external_url',
    'open_support_email',
    'open_network_app',
    'login_item_state',
    'set_login_item',
    'close_button_action',
    'set_close_button_action',
    'network_autostart_state',
    'set_network_autostart',
    'network_autostart_retry',
    'open_login_items',
    'shut_down_app',
    'quit_app',
    'tray_icon_state',
    'set_tray_icon',
    'save_stored_attachment_native',
    'save_image_to_photos',
    'read_clipboard_image',
    'request_microphone_permission',
    'peek_native_channel_share',
    'ack_native_channel_share',
    'peek_native_paper_link',
    'ack_native_paper_link',
    'api_channel_share',
    'api_preview_channel_share',
    'list_text_shares',
    'edit_text_share',
    'read_shared_file',
    'open_mobile_app_settings',
    'ios_use_on_its_own',
    'ios_profile_summary',
    'ios_standalone_retry',
    'voice_ringtone_play',
    'voice_ringtone_stop',
    'voice_call_audio_route',
    'voice_call_audio_outputs',
    'ios_client_state',
    'ios_choose_standalone',
    'ios_move_start',
    'android_client_state',
    'android_choose_standalone',
    'android_standalone_retry',
    'android_core_retry',
    'host_recover',
    'host_unlock',
    'biometry',
    'biometry_enroll',
    'biometry_sign',
    'biometry_forget',
    'cover_in_switcher',
    'host_start_over',
    'peek_native_alert_link',
    'ack_native_alert_link',
    'hold_host_link',
    'release_host_link',
    'inspect_image_locally',
    'prepare_image_locally',
    'discard_image_locally',
    'ios_call_ring_state',
    'ios_call_launch',
    'ios_call_answer',
    'ios_call_end'
]);

function _rsInvokeAvailable() {
    return typeof window.__TAURI_INTERNALS__ !== 'undefined'
        && typeof window.__TAURI_INTERNALS__.invoke === 'function';
}

function _rsWaitForInvoke() {
    if (_rsInvokeAvailable()) return Promise.resolve();
    return new Promise(function(resolve, reject) {
        var attempts = 0;
        var iv = setInterval(function() {
            attempts++;
            if (_rsInvokeAvailable()) {
                clearInterval(iv);
                resolve();
            } else if (attempts >= 40) {
                clearInterval(iv);
                var err = new Error('Tauri IPC not available in this context');
                err.code = 'ipc_unavailable';
                reject(err);
            }
        }, 50);
    });
}

// Runs `read` once Ratspeak Core is ready and on each return: a window can load before its link attaches.
window.RS.eachHostReady = function(read) {
    if (window.RS.hostState && typeof window.RS.hostState.eachReady === 'function') window.RS.hostState.eachReady(read);
    else read();
};

window.RS.invoke = function(name, args) {
    var connected = window.RS.connection
        ? Promise.resolve().then(function() { return window.RS.connection.invoke(name, args || {}); })
        : _rsWaitForInvoke().then(function() {
        if (_RS_LOCAL_COMMANDS.indexOf(name) !== -1) {
            return window.__TAURI_INTERNALS__.invoke(name, args || {});
        }
        // Binary replies (attachment chunks) stay raw bytes through host_call.
        return window.__TAURI_INTERNALS__.invoke('host_call', { name: name, args: args || {} });
    });
    return connected.catch(function(raw) {
        // Preserve `.code` for downstream `err.code === 'not_found'` checks.
        var code = (raw && raw.code) || 'error';
        var message = (raw && raw.message) || (typeof raw === 'string' ? raw : 'Request failed');
        var err = new Error(message);
        err.code = code;
        // Which app an update fixes, when one would.
        if (raw && raw.update) err.update = raw.update;
        throw err;
    });
};

// Copy text to the clipboard, resolving true on success. The synchronous
// execCommand path runs first because navigator.clipboard.writeText silently
// fails in macOS WKWebView; execCommand works in every webview as long as it
// runs inside the user gesture.
window.RS.copyText = function(value) {
    var text = String(value == null ? '' : value);
    var ok = false;
    var ta = null;
    var previousFocus = document.activeElement;
    var sel = document.getSelection();
    var prevRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;
    var inputSelection = previousFocus && typeof previousFocus.selectionStart === 'number'
        ? [previousFocus.selectionStart, previousFocus.selectionEnd, previousFocus.selectionDirection]
        : null;
    try {
        ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        ok = document.execCommand('copy');
    } catch (_) { ok = false; }
    finally {
        var restoreFocus = ta && document.activeElement === ta;
        if (ta && ta.parentNode) ta.parentNode.removeChild(ta);
        // Preserve the composer/keyboard and selection even when execCommand
        // throws. Never leave copied text in a hidden, still-attached textarea.
        try {
            if (restoreFocus && previousFocus && previousFocus.isConnected) {
                previousFocus.focus({ preventScroll: true });
                if (inputSelection) previousFocus.setSelectionRange.apply(previousFocus, inputSelection);
            }
            if (prevRange && sel) { sel.removeAllRanges(); sel.addRange(prevRange); }
        } catch (_) {}
    }
    if (ok) return Promise.resolve(true);
    if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(
            function() { return true; },
            function() { return false; }
        );
    }
    return Promise.resolve(false);
};

var _rsAndroidMediaPermissionSeq = 0;
var _rsAndroidMediaPermissionWaiters = {};

window._onAndroidMediaPermissionResult = function(data) {
    data = data || {};
    var requestId = data.request_id || '';
    var waiter = _rsAndroidMediaPermissionWaiters[requestId];
    if (!waiter) return;
    delete _rsAndroidMediaPermissionWaiters[requestId];
    waiter(!!data.granted);
};

function _rsStopMediaStream(stream) {
    if (!stream || typeof stream.getTracks !== 'function') return;
    stream.getTracks().forEach(function(track) {
        try { track.stop(); } catch (_) {}
    });
}

// Each broker answers { granted, asked }, asked when the system showed its
// prompt for this request; null when it does not apply here.
function _rsAndroidMediaPermission(audio, camera) {
    return new Promise(function(resolve) {
        if (!hasAndroidBridge()
            || typeof window.RatspeakAndroid.hasMediaPermissions !== 'function'
            || typeof window.RatspeakAndroid.requestMediaPermissions !== 'function') {
            resolve(null);
            return;
        }
        try {
            if (window.RatspeakAndroid.hasMediaPermissions(!!audio, !!camera)) {
                resolve({ granted: true, asked: false });
                return;
            }
            var requestId = 'media-' + Date.now() + '-' + (++_rsAndroidMediaPermissionSeq);
            _rsAndroidMediaPermissionWaiters[requestId] = function(granted) {
                resolve({ granted: granted, asked: true });
            };
            window.RatspeakAndroid.requestMediaPermissions(!!audio, !!camera, requestId);
            setTimeout(function() {
                if (!_rsAndroidMediaPermissionWaiters[requestId]) return;
                delete _rsAndroidMediaPermissionWaiters[requestId];
                resolve({ granted: false, asked: true });
            }, 30000);
        } catch (err) {
            window.RS.diag('warn', '[media] Android permission bridge failed:', err);
            resolve(null);
        }
    });
}

function _rsBrowserMediaPermission(audio, camera) {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        return Promise.resolve(null);
    }
    var constraints = {};
    if (audio) constraints.audio = true;
    if (camera) constraints.video = true;
    if (!constraints.audio && !constraints.video) return Promise.resolve(true);
    return navigator.mediaDevices.getUserMedia(constraints).then(function(stream) {
        _rsStopMediaStream(stream);
        return true;
    }).catch(function(err) {
        window.RS.diag('warn', '[media] getUserMedia permission probe failed:', err);
        return false;
    });
}

// On desktop the host records calls and voice messages, so it asks, and the
// system attributes the microphone to Ratspeak Core. This window never
// opens the microphone itself there.
function _rsHostMicrophonePermission(audio) {
    if (!audio || typeof isTauriDesktop !== 'function' || !isTauriDesktop()) {
        return Promise.resolve(null);
    }
    if (!window.RS || typeof RS.invoke !== 'function') {
        return Promise.resolve(false);
    }
    return RS.invoke('voice_microphone_access').then(function(reply) {
        return { granted: !!(reply && reply.granted), asked: !!(reply && reply.asked) };
    }).catch(function(err) {
        window.RS.diag('warn', '[media] host microphone permission failed:', err);
        return { granted: false, asked: false };
    });
}

function _rsNativeMicrophonePermission(audio) {
    var nativeApple = typeof isTauriMobile === 'function' && isTauriMobile() &&
        typeof isIOS === 'function' && isIOS();
    if (!audio || !nativeApple) {
        return Promise.resolve(null);
    }
    if (!window.RS || typeof RS.invoke !== 'function') {
        return Promise.resolve(null);
    }
    return RS.invoke('request_microphone_permission').then(function(reply) {
        return { granted: !!(reply && reply.granted), asked: !!(reply && reply.asked) };
    }).catch(function(err) {
        window.RS.diag('warn', '[media] native microphone permission probe failed:', err);
        return null;
    });
}

function _rsMediaPermission(opts) {
    opts = opts || {};
    var audio = !!opts.audio;
    var camera = !!opts.camera;
    if (!audio && !camera) return Promise.resolve({ granted: true, asked: false });
    function withBrowser(native, browserAudio) {
        return _rsBrowserMediaPermission(browserAudio, camera).then(function(browserGranted) {
            return { granted: browserGranted !== false, asked: native.asked };
        });
    }
    return _rsAndroidMediaPermission(audio, camera).then(function(android) {
        if (android !== null) return android;
        return _rsHostMicrophonePermission(audio).then(function(host) {
            if (host !== null) return host.granted ? withBrowser(host, false) : host;
            return _rsNativeMicrophonePermission(audio).then(function(native) {
                if (native !== null && !native.granted) return native;
                return withBrowser(native || { asked: false }, audio && native === null);
            });
        });
    });
}

window.RS.mediaPermissions = {
    ensure: function(opts) {
        return _rsMediaPermission(opts).then(function(answer) { return answer.granted; });
    },
    // With `asked`: a request that showed the system's prompt.
    request: _rsMediaPermission
};

var _rsAudioPlaybackContext = null;
var _rsAudioPlaybackUnlockInstalled = false;
var _rsAudioPlaybackUnlockInFlight = false;
var _rsAudioPlaybackUnlocked = false;
var _rsAudioPlaybackPrimed = false;
var _rsAudioPlaybackUnlockEvents = ['pointerdown', 'touchend', 'mousedown', 'keydown'];

// Android and iOS play call tones and hold the call's route in this window's
// process, beside the call's audio; its shell answers these commands itself.
// On Android the volume keys belong to this window, so it names the stream they adjust.
function _rsAndroidCallAudio() {
    var bridge = window.RatspeakAndroid || (window.__RATSPEAK_IOS__ === true ? {} : null);
    if (!bridge) return null;
    var routeActive = false;
    function ask(command, args) {
        window.RS.invoke(command, args).catch(function(error) {
            window.RS.diag('warn', '[voice] ' + command + ' failed:', error);
        });
    }
    function volumeStream(stream) {
        if (typeof bridge.setCallVolumeStream === 'function') bridge.setCallVolumeStream(stream);
    }
    function route(action, role, sessionToken) {
        routeActive = action !== 'stop';
        volumeStream(routeActive ? 'call' : 'default');
        ask('voice_call_audio_route', { args: { action: action, role: role || null, session_token: sessionToken || null } });
    }
    return {
        playCallRingtone: function(mode) {
            var incoming = mode === 'incoming';
            volumeStream(incoming ? 'ring' : 'call');
            ask('voice_ringtone_play', { mode: incoming ? 'incoming' : 'outgoing' });
            return true;
        },
        playCallTimeoutCue: function() { ask('voice_ringtone_play', { mode: 'timeout' }); return true; },
        stopCallRingtone: function() {
            if (!routeActive) volumeStream('default');
            ask('voice_ringtone_stop', {});
        },
        primeCallAudioRoute: function(role) { route('prime', role); },
        startCallAudioRoute: function(role, sessionToken) { route('start', role, sessionToken); },
        stopCallAudioRoute: function() { route('stop'); }
    };
}
window.RS = window.RS || {};
window.RS.androidCallAudio = _rsAndroidCallAudio();

function _rsNativeAndroidAudioAvailable() {
    return !!window.RS.androidCallAudio;
}

function _rsAudioPlaybackCtor() {
    return window.AudioContext || window.webkitAudioContext || null;
}

function _rsGetAudioPlaybackContext() {
    if (_rsNativeAndroidAudioAvailable()) return null;
    var ctor = _rsAudioPlaybackCtor();
    if (!ctor) return null;
    if (_rsAudioPlaybackContext && _rsAudioPlaybackContext.state !== 'closed') {
        return _rsAudioPlaybackContext;
    }
    if (_rsAudioPlaybackContext && _rsAudioPlaybackContext.state === 'closed') {
        _rsAudioPlaybackContext = null;
        _rsAudioPlaybackUnlocked = false;
        _rsAudioPlaybackPrimed = false;
    }
    try {
        _rsAudioPlaybackContext = new ctor();
    } catch (err) {
        window.RS.diag('warn', '[audio] playback context unavailable:', err);
        return null;
    }
    return _rsAudioPlaybackContext;
}

function _rsPrimeAudioPlayback(ctx) {
    if (!ctx || _rsAudioPlaybackPrimed) return;
    _rsAudioPlaybackPrimed = true;
    try {
        var gain = ctx.createGain();
        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.connect(ctx.destination);
        var osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(220, ctx.currentTime);
        osc.connect(gain);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.025);
        osc.onended = function() {
            try { gain.disconnect(); } catch (_) {}
        };
    } catch (err) {
        _rsAudioPlaybackPrimed = false;
        window.RS.diag('warn', '[audio] playback priming failed:', err);
    }
}

function _rsInstallAudioPlaybackUnlock() {
    // Android call tones and LXST output use native AudioTracks. Creating a
    // Web Audio destination there would keep a second, silent output path
    // alive and can make the speaker re-open when the Activity resumes.
    if (_rsNativeAndroidAudioAvailable() || _rsAudioPlaybackUnlockInstalled) return;
    _rsAudioPlaybackUnlockInstalled = true;
    var unlock = function() {
        if (_rsAudioPlaybackUnlockInFlight) return;
        _rsAudioPlaybackUnlockInFlight = true;
        window.RS.audioPlayback.ensure({ installUnlock: false }).then(function(ok) {
            _rsAudioPlaybackUnlockInFlight = false;
            if (!ok) return;
            _rsAudioPlaybackUnlockEvents.forEach(function(eventName) {
                document.removeEventListener(eventName, unlock, true);
            });
        }).catch(function() {
            _rsAudioPlaybackUnlockInFlight = false;
        });
    };
    _rsAudioPlaybackUnlockEvents.forEach(function(eventName) {
        document.addEventListener(eventName, unlock, true);
    });
}

function _rsEnsureAudioPlayback(opts) {
    opts = opts || {};
    if (opts.installUnlock !== false) _rsInstallAudioPlaybackUnlock();
    var ctx = _rsGetAudioPlaybackContext();
    if (!ctx) return Promise.resolve(false);
    var needsResume = ctx.state === 'suspended' || ctx.state === 'interrupted';
    var resume = (needsResume && typeof ctx.resume === 'function')
        ? ctx.resume()
        : Promise.resolve();
    return Promise.resolve(resume).then(function() {
        _rsPrimeAudioPlayback(ctx);
        _rsAudioPlaybackUnlocked = ctx.state === 'running';
        var ready = _rsAudioPlaybackUnlocked ||
            (ctx.state !== 'suspended' && ctx.state !== 'interrupted' && ctx.state !== 'closed');
        if (ready) {
            try { document.dispatchEvent(new CustomEvent('rs-audio-playback-ready')); } catch (_) {}
        }
        return ready;
    }).catch(function(err) {
        window.RS.diag('warn', '[audio] playback permission/unlock failed:', err);
        return false;
    });
}

window.RS.audioPlayback = {
    ensure: _rsEnsureAudioPlayback,
    installUnlock: _rsInstallAudioPlaybackUnlock,
    context: _rsGetAudioPlaybackContext,
    isReady: function() {
        var ctx = _rsAudioPlaybackContext;
        return !!(_rsAudioPlaybackUnlocked || (ctx &&
            ctx.state !== 'suspended' &&
            ctx.state !== 'interrupted' &&
            ctx.state !== 'closed'));
    }
};

// Connection event bridge. Returns Promise<unlisten-fn>; await before assuming
// the handler is live. Required subscriptions reject with a static error so
// callers such as Activity can retry a late iOS bridge instead of mistaking a
// no-op unlisten function for a successfully installed listener.
window.RS.listen = function(eventName, handler, options) {
    options = options || {};
    if (window.RS.connection) return window.RS.connection.listen(eventName, handler, options);
    function attach() {
        return window.__TAURI__.event.listen(eventName, function(ev) {
            try { handler(ev && ev.payload); } catch (e) { window.RS.diag('error', '[RS.listen]', eventName, e); }
        });
    }
    if (window.__TAURI__ && window.__TAURI__.event && typeof window.__TAURI__.event.listen === 'function') {
        return attach();
    }
    return new Promise(function(resolve, reject) {
        var attempts = 0;
        var iv = setInterval(function() {
            attempts++;
            if (window.__TAURI__ && window.__TAURI__.event && typeof window.__TAURI__.event.listen === 'function') {
                clearInterval(iv);
                resolve(attach());
            } else if (attempts >= 20) {
                clearInterval(iv);
                if (options.required === true) {
                    var err = new Error('Required Tauri event bridge is unavailable');
                    err.code = 'event_bridge_unavailable';
                    reject(err);
                } else {
                    window.RS.diag('warn', '[RS.listen] Tauri event bridge never appeared, dropping subscription:', eventName);
                    resolve(function() {});
                }
            }
        }, 50);
    });
};

function _rsRawIpcBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    throw new Error('Attachment chunk response was not binary');
}

// WebKitGTK pastes an image as nothing at all (WebKit bug 218519), and
// lists no items or types even for text, so only getData tells them apart.
function _rsPastesImagesAsNothing() {
    return isTauriDesktop() && /linux/i.test(navigator.userAgent);
}

// The GTK clipboard's image as a PNG file, or null when it holds none.
function _rsReadNativeClipboardImage() {
    return RS.invoke('read_clipboard_image').then(function(raw) {
        var bytes = _rsRawIpcBytes(raw);
        return bytes.byteLength ? new File([bytes], 'image.png', { type: 'image/png' }) : null;
    });
}

// Fetch an LXMF file attachment as bounded raw IPC chunks. This deliberately
// avoids retaining whole-file base64/JSON strings in either WebView or Rust.
// Caller must URL.revokeObjectURL when done — `RS.saveFile` does this on a timer.
window.RS.fileMetadata = function(storedName) {
    return window.RS.invoke('api_file_metadata', { storedName: storedName });
};

var _rsFileDownloadInFlight = {};
var _rsLargeFileDownloadActive = false;
var _rsLargeFileDownloadQueue = Promise.resolve();
var _rsSmallFileDownloadBytes = 0;

function _rsWithLargeFileDownload(read) {
    // Hydration may request several images at once. Wait for the single large
    // allocation lane instead of turning ordinary contention into a failure.
    var download = _rsLargeFileDownloadQueue.then(function() {
        _rsLargeFileDownloadActive = true;
        return Promise.resolve().then(read).finally(function() {
            _rsLargeFileDownloadActive = false;
        });
    });
    _rsLargeFileDownloadQueue = download.catch(function() {});
    return download;
}

window.RS.fileDownload = function(storedName, knownMeta) {
    if (_rsFileDownloadInFlight[storedName]) return _rsFileDownloadInFlight[storedName];
    var metadata = knownMeta
        ? Promise.resolve(knownMeta)
        : window.RS.fileMetadata(storedName);
    var lane = null;
    var admittedBytes = 0;
    var download = metadata.then(function(meta) {
        var size = Number(meta && meta.size) || 0;
        if (size > (1024 * 1024 - 1)) {
            lane = 'large';
        } else {
            if (_rsSmallFileDownloadBytes + size > 8 * 1024 * 1024) {
                var pressure = new Error('Attachment memory budget is currently full');
                pressure.code = 'attachment_memory_pressure';
                throw pressure;
            }
            _rsSmallFileDownloadBytes += size;
            admittedBytes = size;
            lane = 'small';
        }
        function readFile() {
            // Allocate only after admission, including for queued work.
            var chunkBytes = Math.min(Number(meta && meta.chunk_bytes) || (256 * 1024), 256 * 1024);
            var chunks = [];
            var offset = 0;

            function readNext() {
                if (offset >= size) return Promise.resolve();
                var length = Math.min(chunkBytes, size - offset);
                return window.RS.invoke('api_file_read_chunk', {
                    storedName: storedName,
                    offset: offset,
                    length: length,
                }).then(function(raw) {
                    var bytes = _rsRawIpcBytes(raw);
                    if (bytes.byteLength !== length) throw new Error('Attachment chunk was truncated');
                    chunks.push(bytes);
                    offset += length;
                    return readNext();
                });
            }

            return readNext().then(function() {
                var mime = (meta && meta.mime) || 'application/octet-stream';
                var blob = new Blob(chunks, { type: mime });
                return {
                    url: URL.createObjectURL(blob),
                    blob: blob,
                    size: blob.size,
                    filename: (meta && meta.filename) || storedName,
                    mime: mime,
                };
            });
        }
        return lane === 'large' ? _rsWithLargeFileDownload(readFile) : readFile();
    }).finally(function() {
        if (lane === 'small') {
            _rsSmallFileDownloadBytes = Math.max(0, _rsSmallFileDownloadBytes - admittedBytes);
        }
        if (_rsFileDownloadInFlight[storedName] === download) {
            delete _rsFileDownloadInFlight[storedName];
        }
    });
    _rsFileDownloadInFlight[storedName] = download;
    return download;
};

var _rsAndroidFileSaveSeq = 0;
var _rsAndroidFileSaveWaiters = {};

window._onAndroidFileSaveResult = function(data) {
    data = data || {};
    var requestId = data.request_id || '';
    var waiter = _rsAndroidFileSaveWaiters[requestId];
    if (!waiter) return;
    delete _rsAndroidFileSaveWaiters[requestId];
    if (data.success) {
        waiter.resolve(data);
    } else {
        var err = new Error(data.error || 'Save failed');
        err.code = 'native_save_failed';
        waiter.reject(err);
    }
};

function _rsNativeAndroidSave(file, opts) {
    opts = opts || {};
    if (!hasAndroidBridge() || !file.data_base64) return null;
    var bridge = window.RatspeakAndroid;
    var image = /^image\//i.test(file.mime || '');
    var method = image && opts.preferPhotos && typeof bridge.saveImageToPhotos === 'function'
        ? 'saveImageToPhotos'
        : (typeof bridge.saveFileDocument === 'function' ? 'saveFileDocument' : null);
    if (!method) return null;
    return new Promise(function(resolve, reject) {
        var requestId = 'file-save-' + Date.now() + '-' + (++_rsAndroidFileSaveSeq);
        _rsAndroidFileSaveWaiters[requestId] = { resolve: resolve, reject: reject };
        try {
            bridge[method](file.filename || 'download', file.data_base64 || '', file.mime || 'application/octet-stream', requestId);
        } catch (err) {
            delete _rsAndroidFileSaveWaiters[requestId];
            reject(err);
        }
        setTimeout(function() {
            if (!_rsAndroidFileSaveWaiters[requestId]) return;
            delete _rsAndroidFileSaveWaiters[requestId];
            var timeout = new Error('Save timed out');
            timeout.code = 'native_save_timeout';
            reject(timeout);
        }, 60000);
    });
}

function _rsNativeIosSavePhoto(file, opts) {
    opts = opts || {};
    if (!isIOS() || !file.data_base64 || !opts.preferPhotos || !/^image\//i.test(file.mime || '')) return null;
    if (typeof window.RS.invoke !== 'function') return null;
    return window.RS.invoke('save_image_to_photos', {
        filename: file.filename || 'image',
        mime: file.mime || 'image/png',
        dataBase64: file.data_base64 || ''
    });
}

function _rsSaveStoredFileNative(storedName, opts) {
    if (!(isTauriMobile() || isTauriDesktop()) || typeof window.RS.invoke !== 'function') return null;
    opts = opts || {};
    var requestId = 'stored-save-' + Date.now() + '-' + (++_rsAndroidFileSaveSeq);
    var callbackPromise = null;
    if (isAndroid()) {
        callbackPromise = new Promise(function(resolve, reject) {
            _rsAndroidFileSaveWaiters[requestId] = { resolve: resolve, reject: reject };
            setTimeout(function() {
                if (!_rsAndroidFileSaveWaiters[requestId]) return;
                delete _rsAndroidFileSaveWaiters[requestId];
                var timeout = new Error('Save timed out');
                timeout.code = 'native_save_timeout';
                reject(timeout);
            }, 60000);
        });
    }
    return window.RS.invoke('save_stored_attachment_native', {
        storedName: storedName,
        preferPhotos: !!opts.preferPhotos,
        requestId: requestId,
    }).then(function(status) {
        if (status === 'complete') return true;
        if (status === 'cancelled') return false;
        if (status === 'pending' && callbackPromise) return callbackPromise;
        delete _rsAndroidFileSaveWaiters[requestId];
        var unsupported = new Error('Native stored-file save is unavailable');
        unsupported.code = 'native_save_unsupported';
        throw unsupported;
    }, function(error) {
        delete _rsAndroidFileSaveWaiters[requestId];
        throw error;
    });
}

function _rsShareFile(file) {
    if (!navigator.share || typeof File === 'undefined') return null;
    try {
        if (!file.blob) return null;
        var shareFile = new File([file.blob], file.filename || 'download', {
            type: file.mime || 'application/octet-stream'
        });
        if (navigator.canShare && !navigator.canShare({ files: [shareFile] })) return null;
        return navigator.share({ files: [shareFile], title: file.filename || 'Ratspeak file' });
    } catch (_) {
        return null;
    }
}

// Blob URL is auto-revoked after 60s.
window.RS.saveDownloadedFile = function(file, opts) {
    opts = opts || {};
    var nativeAndroid = _rsNativeAndroidSave(file, opts);
    if (nativeAndroid) return nativeAndroid;
    var nativeIosPhoto = _rsNativeIosSavePhoto(file, opts);
    if (nativeIosPhoto) return nativeIosPhoto;
    if (isTauriMobile()) {
        var shared = _rsShareFile(file);
        if (shared) return shared;
    }
    // An Android WebView ignores a download link, so saying "Saved" would be untrue.
    if (hasAndroidBridge()) {
        var unsaved = new Error('This file could not be saved');
        unsaved.code = 'native_save_unsupported';
        return Promise.reject(unsaved);
    }
    return Promise.resolve().then(function() {
        var a = document.createElement('a');
        a.href = file.url;
        a.download = file.filename || 'download';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function() { try { URL.revokeObjectURL(file.url); } catch (_) {} }, 60000);
        return file;
    });
};

window.RS.saveFile = function(storedName, opts) {
    var nativeSave = _rsSaveStoredFileNative(storedName, opts || {});
    if (nativeSave) {
        return nativeSave.catch(function(error) {
            if (!error || error.code !== 'native_save_unsupported') throw error;
            return window.RS.fileDownload(storedName).then(function(f) {
                return window.RS.saveDownloadedFile(f, opts || {});
            });
        });
    }
    return window.RS.fileDownload(storedName).then(function(f) {
        return window.RS.saveDownloadedFile(f, opts || {});
    });
};

window.RS.openExternalUrl = function(url) {
    if (!url) return Promise.resolve(false);
    var clean = String(url).trim();
    if (!/^https?:\/\//i.test(clean)) clean = 'https://' + clean;
    if (hasAndroidBridge() && typeof window.RatspeakAndroid.openExternalUrl === 'function') {
        try {
            return Promise.resolve(!!window.RatspeakAndroid.openExternalUrl(clean));
        } catch (error) {
            return Promise.reject(error);
        }
    }
    if (_rsInvokeAvailable() || isTauriMobile() || isTauriDesktop()) {
        return window.RS.invoke('open_external_url', { url: clean }).then(function() { return true; });
    }
    try {
        var opened = window.open(clean, '_blank');
        if (opened) opened.opener = null;
        return Promise.resolve(!!opened);
    } catch (error) {
        return Promise.reject(error);
    }
};

window.RS.openSupportEmail = function(subject, body) {
    var cleanSubject = String(subject || '').trim();
    var cleanBody = String(body || '');
    if (!cleanSubject || cleanSubject.length > 180 || cleanBody.length > 8000) {
        return Promise.reject(new Error('Invalid support email'));
    }
    if (hasAndroidBridge() && typeof window.RatspeakAndroid.openSupportEmail === 'function') {
        try {
            return Promise.resolve(!!window.RatspeakAndroid.openSupportEmail(cleanSubject, cleanBody));
        } catch (_) {}
    }
    if (typeof window.RS.invoke === 'function') {
        return window.RS.invoke('open_support_email', {
            subject: cleanSubject,
            body: cleanBody
        }).then(function() { return true; }).catch(function() { return false; });
    }
    return Promise.resolve(false);
};

// Native notifications share one app preference. Android permission recovery
// uses its Activity bridge; iOS and desktop use Tauri's notification plugin.
var _desktopNotifEnabled = true;
var _mobileNotificationPermissionKey = 'ratspeak_notification_permission_requested';

function _mobileNotificationPermissionWasRequested() {
    try { return localStorage.getItem(_mobileNotificationPermissionKey) === '1'; }
    catch (_) { return false; }
}

function _markMobileNotificationPermissionRequested() {
    try { localStorage.setItem(_mobileNotificationPermissionKey, '1'); }
    catch (_) {}
}

function _rsNotifyInvoke(cmd, payload) {
    return window.__TAURI_INTERNALS__.invoke('plugin:notification|' + cmd, payload || {});
}

// Mobile-only; desktop falls back to navigator.vibrate (no-op on macOS/Windows).
function _rsHapticsInvoke(method, payload) {
    var commandMap = {
        impactFeedback: 'impact_feedback',
        notificationFeedback: 'notification_feedback',
        selectionFeedback: 'selection_feedback'
    };
    var command = commandMap[method] || method;
    return window.__TAURI_INTERNALS__.invoke('plugin:haptics|' + command, payload || {});
}

window.rsNotify = {
    setEnabled: function(enabled) { _desktopNotifEnabled = !!enabled; },
    isEnabled: function() { return _desktopNotifEnabled; },
    available: function() {
        if (window.RS && window.RS.isWeb && window.RS.isWeb()) return false;
        if (hasAndroidBridge()) return true;
        if (window.__TAURI_INTERNALS__) return true;
        return 'Notification' in window;
    },
    permissionState: function() {
        if (hasAndroidBridge() && typeof window.RatspeakAndroid.notificationAuthorizationStatus === 'function') {
            try { return Promise.resolve(window.RatspeakAndroid.notificationAuthorizationStatus()); }
            catch (_) { return Promise.resolve('unavailable'); }
        }
        if (window.__TAURI_INTERNALS__) {
            return _rsNotifyInvoke('is_permission_granted').then(function(granted) {
                if (granted === true) return 'granted';
                if (granted === false && isTauriMobile()) {
                    return _mobileNotificationPermissionWasRequested() ? 'denied' : 'prompt';
                }
                return granted === false ? 'denied' : 'prompt';
            }).catch(function() { return 'unavailable'; });
        }
        if ('Notification' in window) return Promise.resolve(Notification.permission);
        return Promise.resolve('unavailable');
    },
    requestPermission: function() {
        if (hasAndroidBridge() && typeof window.RatspeakAndroid.requestNotificationPermission === 'function') {
            try {
                _markMobileNotificationPermissionRequested();
                window.RatspeakAndroid.requestNotificationPermission();
            }
            catch (_) { return Promise.resolve('unavailable'); }
            return Promise.resolve('prompt');
        }
        if (window.__TAURI_INTERNALS__) {
            return _rsNotifyInvoke('is_permission_granted').then(function(granted) {
                if (granted === true) return 'granted';
                if (granted === false && (!isTauriMobile() || _mobileNotificationPermissionWasRequested())) {
                    return 'denied';
                }
                if (isTauriMobile()) _markMobileNotificationPermissionRequested();
                return _rsNotifyInvoke('request_permission');
            }).catch(function(err) {
                window.RS.diag('warn', '[rsNotify] permission probe failed:', err);
                return 'default';
            });
        }
        if ('Notification' in window) {
            if (Notification.permission !== 'default') return Promise.resolve(Notification.permission);
            return Notification.requestPermission();
        }
        return Promise.resolve('default');
    },
    send: function(opts) {
        if (!opts || !opts.title) return;
        if (window.RS && window.RS.isWeb && window.RS.isWeb()) return;
        if (isTauriMobile()) return;
        if (!_desktopNotifEnabled) return;
        if (window.__TAURI_INTERNALS__) {
            var payload = { options: { title: String(opts.title), body: String(opts.body || '') } };
            _rsNotifyInvoke('notify', payload).catch(function(err) {
                window.RS.diag('warn', '[rsNotify] notify failed:', err);
            });
            return;
        }
        if ('Notification' in window && Notification.permission === 'granted') {
            var notif = new Notification(opts.title, {
                body: opts.body || '',
                tag: opts.tag || undefined,
                silent: false,
            });
            if (typeof opts.onClick === 'function') {
                notif.onclick = function() {
                    window.focus();
                    try { opts.onClick(); } catch (_) {}
                    notif.close();
                };
            }
        }
    }
};

function disableAutoCorrect(el) {
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('autocapitalize', 'none');
    el.setAttribute('spellcheck', 'false');
}

var _cachedIdentityHash = RS.privateStorage.getItem('ratspeak_identity_hash') || '';
var _cachedIdentityName = RS.privateStorage.getItem('ratspeak_identity_name') || '';

// The host's `network_reach`: whether the network is up, and its path index's revision.
var lastReach = null;
// null = nothing heard yet (allow backend gate); false = confirmed offline.
var _anyInterfaceOnline = null;


// Set when data changes while a view is inactive; consumed on view entry.
var _viewDirty = {};
function markViewDirty(viewId) { _viewDirty[viewId] = true; }
function clearViewDirty(viewId) { delete _viewDirty[viewId]; }
function isViewActive(viewId) {
    var el = document.getElementById('view-' + viewId);
    return el && el.classList.contains('active');
}

// Row metrics follow width and text scale, not height; hidden views mark dirty. Returns the gated relayout.
function watchViewLayout(viewId, onLayout, onHeight) {
    var width = window.innerWidth;
    function relayout() {
        if (isViewActive(viewId)) onLayout();
        else markViewDirty(viewId);
    }
    window.addEventListener('resize', function() {
        var next = window.innerWidth;
        if (next !== width) {
            width = next;
            relayout();
        } else if (onHeight && isViewActive(viewId)) {
            onHeight();
        }
    }, { passive: true });
    return relayout;
}

var lxmfIdentityHash = null;

function prettySize(num) {
    if (num === null || num === undefined) return '\u2014';
    if (num < 1000) return num + ' B';
    if (num < 1000000) return Math.round(num / 1000) + ' KB';
    if (num < 1000000000) return (num / 1000000).toFixed(1) + ' MB';
    return (num / 1000000000).toFixed(2) + ' GB';
}

function prettyTime(seconds) {
    if (seconds === null || seconds === undefined) return '\u2014';
    var d = Math.floor(seconds / 86400);
    var h = Math.floor((seconds % 86400) / 3600);
    var m = Math.floor((seconds % 3600) / 60);
    var s = Math.floor(seconds % 60);
    var pad = function(n) { return n < 10 ? '0' + n : '' + n; };
    if (d > 0) return d + 'd ' + pad(h) + 'h';
    if (h > 0) return h + 'h ' + pad(m) + 'm';
    if (m > 0) return m + 'm ' + pad(s) + 's';
    return pad(s) + 's';
}

var _use12Hour = (function() {
    try {
        var hc = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
        return hc === 'h12' || hc === 'h11';
    } catch (e) { return false; }
})();

var _dateOrderDMY = (function() {
    try {
        var parts = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'numeric' }).formatToParts(new Date(2000, 0, 15));
        for (var i = 0; i < parts.length; i++) {
            if (parts[i].type === 'day') return true;
            if (parts[i].type === 'month') return false;
        }
    } catch (e) {}
    return false;
})();

function formatTime(ts) {
    if (!ts) return '';
    return _formatClockMinute(new Date(ts * 1000));
}

function formatConvTime(ts) {
    if (!ts) return '';
    var d = new Date(ts * 1000);
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var msgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var diffDays = Math.round((today - msgDay) / 86400000);
    if (diffDays === 0) {
        var m = d.getMinutes().toString().padStart(2, '0');
        if (_use12Hour) {
            var h = d.getHours();
            var period = h >= 12 ? 'PM' : 'AM';
            h = h % 12 || 12;
            return h + ':' + m + ' ' + period;
        }
        return d.getHours().toString().padStart(2, '0') + ':' + m;
    }
    if (diffDays === 1) return 'yesterday';
    if (diffDays <= 7) return diffDays + 'd';
    var dd = d.getDate().toString().padStart(2, '0');
    var mm = (d.getMonth() + 1).toString().padStart(2, '0');
    var yyyy = d.getFullYear();
    if (yyyy === now.getFullYear()) return _dateOrderDMY ? dd + '/' + mm : mm + '/' + dd;
    return _dateOrderDMY ? dd + '/' + mm + '/' + yyyy : mm + '/' + dd + '/' + yyyy;
}

function _formatClockMinute(d) {
    var m = d.getMinutes().toString().padStart(2, '0');
    if (_use12Hour) {
        var h = d.getHours();
        var period = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return h + ':' + m + ' ' + period;
    }
    return d.getHours().toString().padStart(2, '0') + ':' + m;
}

function formatLastHeard(ts) {
    if (!ts) return 'No activity yet';
    var d = new Date(ts * 1000);
    var now = new Date();
    var diffSecs = Math.max(0, Math.floor((now.getTime() - d.getTime()) / 1000));
    if (diffSecs < 60) return 'just now';
    if (diffSecs < 3600) {
        var mins = Math.max(1, Math.floor(diffSecs / 60));
        return mins + ' minute' + (mins === 1 ? '' : 's') + ' ago';
    }

    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var heardDay = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var diffDays = Math.round((today - heardDay) / 86400000);
    var time = _formatClockMinute(d);
    if (diffDays === 0) return 'today at ' + time;
    if (diffDays === 1) return 'yesterday at ' + time;
    if (diffDays < 7) {
        return d.toLocaleDateString(undefined, { weekday: 'long' }) + ' at ' + time;
    }
    if (d.getFullYear() === now.getFullYear()) {
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' at ' + time;
    }
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function shortHash(fullHash, front, back) {
    if (!fullHash) return '';
    front = front || 8;
    back = back || 4;
    if (fullHash.length <= front + back + 1) return fullHash;
    return fullHash.substring(0, front) + '\u2026' + fullHash.slice(-back);
}

function copyableHash(fullHash, displayLength) {
    if (!fullHash) return '<span class="hash-copy">&mdash;</span>';
    var displayText = fullHash;
    if (displayLength && fullHash.length > displayLength) {
        displayText = shortHash(fullHash, displayLength, 4);
    }
    return '<button class="hash-copy" type="button" dir="ltr" data-full="' + escapeHtml(fullHash) +
        '" aria-label="Copy address ' + escapeHtml(fullHash) +
        '" title="Copy ' + escapeHtml(fullHash) + '">' +
        escapeHtml(displayText) + '</button>';
}

function debounce(fn, delay) {
    var timer = null;
    return function() {
        var ctx = this, args = arguments;
        if (timer) clearTimeout(timer);
        timer = setTimeout(function() { fn.apply(ctx, args); }, delay);
    };
}

// Dashboard is a desktop quickview, not a destination in the native/compact
// tab bar. Native WebViews can briefly report a wide viewport during first
// layout, so the injected platform flag is authoritative and width is only a
// browser/responsive fallback.
function appUsesMobileNavigation() {
    var nativeMobile = typeof isTauriMobile === 'function' && isTauriMobile();
    var compact = typeof isCompactLayout === 'function' && isCompactLayout();
    return nativeMobile || compact;
}

function appLandingView() {
    return appUsesMobileNavigation() ? 'peers' : 'dashboard';
}

function waitForServerAndReload(maxRetries, targetPath) {
    maxRetries = maxRetries || 30;
    var target = targetPath || '/#' + appLandingView();
    var attempt = 0;
    function getDelay() {
        if (attempt <= 10) return 1000;
        if (attempt <= 20) return 1500;
        return 2000;
    }
    function tryReload() {
        attempt++;
        RS.invoke('api_version').then(function() {
            window.location.href = target;
            window.location.reload();
        }).catch(function() {
            if (attempt < maxRetries) {
                setTimeout(tryReload, getDelay());
            } else {
                window.location.href = target;
                window.location.reload();
            }
        });
    }
    // Cover port release + process restart + hub startup.
    setTimeout(tryReload, 6000);
}

document.addEventListener('click', function(e) {
    var target = e.target.closest('.hash-copy');
    if (!target || !target.dataset.full) return;

    e.stopPropagation();
    var fullHash = target.dataset.full;
    RS.copyText(fullHash).then(function(ok) {
        if (ok) {
            showCopyConfirmationToast('Address');
            target.classList.add('copied');
            setTimeout(function() { target.classList.remove('copied'); }, 850);
        } else {
            target.textContent = fullHash;
            target.title = 'Address selected for manual copy';
            var range = document.createRange();
            range.selectNodeContents(target);
            var sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        }
    });
});

function animateCountUp(element, target, duration) {
    if (!element) return;
    duration = duration || 400;
    var start = parseInt(element.textContent) || 0;
    if (start === target) return;
    var startTime = null;
    function step(timestamp) {
        if (!startTime) startTime = timestamp;
        var progress = Math.min((timestamp - startTime) / duration, 1);
        var eased = 1 - Math.pow(1 - progress, 3);
        element.textContent = Math.round(start + (target - start) * eased);
        if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
}

var _lifecycleWasHidden = false;

function _postLifecycleForeground(foreground, detail) {
    if (!window.__RATSPEAK_DESKTOP__) {
        if (foreground) {
            var mobileDetail = detail || {};
            mobileDetail.foreground = true;
            try {
                document.dispatchEvent(new CustomEvent('rs-lifecycle-foreground-handled', { detail: mobileDetail }));
            } catch (_) {}
        }
        return Promise.resolve(true);
    }
    // A blur is not a background edge: the network follows visibility, attention follows focus.
    return RS.invoke('api_set_foreground', {
        args: { foreground: !document.hidden, attention: foreground },
    }).then(function() {
        if (foreground) {
            var eventDetail = detail || {};
            eventDetail.foreground = true;
            try {
                document.dispatchEvent(new CustomEvent('rs-lifecycle-foreground-handled', { detail: eventDetail }));
            } catch (_) {}
        }
        return true;
    }, function() { return false; });
}

function _currentLifecycleForeground() {
    if (window.__RATSPEAK_DESKTOP__) {
        return !document.hidden && document.hasFocus();
    }
    if (!window.__TAURI_INTERNALS__ && typeof document.hasFocus === 'function') {
        return !document.hidden && document.hasFocus();
    }
    return !document.hidden;
}

window.RS.isAttentionForeground = function() {
    return _currentLifecycleForeground();
};

// On Android the service keeps the process alive, so a resume doesn't
// trigger backend deltas — explicitly re-fetch on hidden→visible.
function _refreshAfterResume() {
    if (typeof loadIdentities === 'function') loadIdentities();
    if (typeof loadConversations === 'function') loadConversations();
    // The open conversation takes the host's rows; reading them also marks it read.
    if (typeof reconcileActiveConversation === 'function') reconcileActiveConversation();
}

// visibilitychange doesn't fire on initial visible state.
_postLifecycleForeground(_currentLifecycleForeground(), { source: 'initial', persisted: false });
_lifecycleWasHidden = document.hidden;

function _handleLifecycleChange() {
    var foreground = _currentLifecycleForeground();
    var nowVisible = !document.hidden;
    var lifecycleHandled = _postLifecycleForeground(foreground, { source: 'lifecycle', persisted: false });
    if (!window.__RATSPEAK_DESKTOP__ && nowVisible && _lifecycleWasHidden) {
        lifecycleHandled.then(function(handled) { if (handled) _refreshAfterResume(); });
    }
    _lifecycleWasHidden = !nowVisible;
}

document.addEventListener('visibilitychange', _handleLifecycleChange);
window.addEventListener('focus', _handleLifecycleChange);
window.addEventListener('blur', _handleLifecycleChange);

if (!window.__RATSPEAK_DESKTOP__) {

    // pageshow covers mobile Safari bfcache where visibilitychange may not fire.
    window.addEventListener('pageshow', function(e) {
        if (e.persisted) {
            _postLifecycleForeground(true, { source: 'pageshow', persisted: true }).then(function(handled) {
                if (handled) _refreshAfterResume();
            });
            _lifecycleWasHidden = false;
        }
    });
}

// Pressure on the network's process arrives as an event; on Android this
// window's own process reports its pressure through the same function.
function _rsAttachmentMemoryPressure(critical) {
    if (typeof handleAttachmentMemoryPressure === 'function') {
        handleAttachmentMemoryPressure(!!critical);
    }
    if (window.RS && RS.voiceMemos && typeof RS.voiceMemos.releaseInactiveMedia === 'function') {
        RS.voiceMemos.releaseInactiveMedia(!!critical);
    }
}
window._rsAttachmentMemoryPressure = _rsAttachmentMemoryPressure;
RS.listen('attachment_memory_pressure', function(payload) {
    _rsAttachmentMemoryPressure(payload && payload.critical);
}).catch(function() {});

// This app's window shown or hidden (the shell's word; a hidden desktop window can still read
// document.hidden as false): hidden, animations pause (CSS) and periodic refreshes skip.
window.RS.windowShown = function() {
    return !document.documentElement.hasAttribute('data-window-hidden') && !document.hidden;
};
(function() {
    if (!window.__RATSPEAK_DESKTOP__) return;
    function apply(shown) {
        if (typeof shown !== 'boolean') return;
        var was = window.RS.windowShown();
        document.documentElement.toggleAttribute('data-window-hidden', !shown);
        if (shown && !was) window.dispatchEvent(new Event('rs-window-shown'));
    }
    Promise.resolve(window.RS.listen('window_shown', function(payload) { apply(payload && payload.shown); })).catch(function() {});
    // A focused window is on screen, whatever an earlier read said.
    window.addEventListener('focus', function() { apply(true); });
    Promise.resolve(window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke('host_state'))
        .then(function(state) {
            // A window that already has focus is on screen, even if a reload left the link unseen.
            var shown = state && state.window_shown;
            if (shown === false && typeof document.hasFocus === 'function' && document.hasFocus()) shown = true;
            apply(shown);
        }, function() {});
})();
