// Ratspeak's first run: a new person sets up inside Ratspeak, in the
// host gate, then may take a short tour: W5 joins a Ratspeak server in place,
// W6 adds the first person. The identity's recovery phrase never
// reaches this window. Both W1 choices pass through this app's agreement,
// which also holds the gate at the first ready for a
// profile that never accepted it or whose documents changed since. A browser
// (Web access) gets only that gate, once per browser; it has no first run.
(function() {
    'use strict';

    var CREATE_TIMEOUT_MS = 60000;
    // Each start row runs at least this long before it turns Done, and the
    // list holds this long after its last, so early work still ticks row by
    // row. A minimum, never an addition to real work.
    var STEP_MIN_MS = 600;
    // An agreement read this recently is not read again before it is asked for.
    var AGREEMENT_FRESH_MS = 2000;
    var START_POLL_MS = 150;
    // The announce stamp shows its seconds from this long, and Continue from this long, after its row starts.
    var STAMP_SECONDS_MS = 2000;
    var STAMP_SLOW_MS = 3000;
    var START_ROWS = ['identity', 'network', 'stamp'];
    var START_LABELS = { identity: 'Creating your identity', network: 'Starting the network', stamp: 'Making your announce stamp' };
    var START_LEAD = 'Getting everything ready. This takes a moment.';
    var STAMP_SLOW_LEAD = 'Almost ready. Your stamp is taking a little longer on this device.';
    var STAMP_SLOW_NOTE = 'You can continue. The stamp finishes in the background, and your first announce goes out when it’s done.';
    var TOUR_KEY = 'ratspeak_welcome_tour';
    // Earlier versions kept a note of their own; either key says this window ran.
    var COMPANION_KEY = 'ratspeak_companion_note';
    var HOLD_STATES = ['connecting', 'starting', 'switching', 'ready', 'identity_needed'];
    var SERVERS = [
        { id: 'ratspeak-ruby', tone: 'ruby', name: 'Ruby' },
        { id: 'ratspeak-emerald', tone: 'emerald', name: 'Emerald' },
        { id: 'ratspeak-diamond', tone: 'diamond', name: 'Diamond' }
    ];
    var RESTORE_NOTE = 'Restore your identity in Ratspeak Core. Ratspeak continues once it’s ready.';
    var AGREEMENT_LEADS = {
        first: 'Ratspeak has no account and no tracking. These explain the rest.',
        existing: 'Agree once to keep using Ratspeak. Your messages, contacts, and settings stay as they are.'
    };

    var gate = document.getElementById('host-gate');
    var root = document.getElementById('host-gate-welcome');
    var step = null;
    var savedName = '';
    var createdName = '';
    var creating = false;
    var restoring = false;
    var createTimer = null;
    var startRun = null;
    // W5: joins started here (id → 'joining' | 'failed'), the host's network status, the Diamond confirm.
    var connect = null;
    // This app's acceptance, read from its own preferences; the tick lasts for the page (W2's Back keeps it).
    var agreement = { loaded: false, readAt: 0, accepted: null, kept: {}, path: null, variant: null };
    var identityReady = false;
    var tour = 'tour';
    // The get screen's variant, and the names the move shows.
    var getExisting = false;
    var moveNames = [];

    function store(key, value) {
        try {
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
        } catch (_) {}
    }

    function stored(key) {
        try { return localStorage.getItem(key); } catch (_) { return null; }
    }

    function esc(text) {
        return typeof escapeHtml === 'function' ? escapeHtml(text) : String(text);
    }

    function setLive(text) {
        var status = document.getElementById('host-gate-status');
        if (status) status.textContent = text || '';
    }

    // The dialog is named by the step on screen, never by the hidden gate copy.
    function show() {
        if (!root || !gate) return;
        gate.classList.add('host-gate--welcome');
        root.hidden = false;
        gate.setAttribute('aria-labelledby', 'welcome-step-title');
        gate.removeAttribute('aria-describedby');
    }

    function hide() {
        if (!root || !gate) return;
        gate.classList.remove('host-gate--welcome');
        root.hidden = true;
        root.innerHTML = '';
        gate.setAttribute('aria-labelledby', 'host-gate-title');
        gate.setAttribute('aria-describedby', 'host-gate-detail');
    }

    function focusTitle() {
        var title = root && root.querySelector('.welcome-title');
        if (title && typeof title.focus === 'function') {
            try { title.focus({ preventScroll: true }); } catch (_) { title.focus(); }
        }
        if (title) setLive(title.textContent);
    }

    function render(next, html, after) {
        step = next;
        show();
        root.dataset.step = next;
        root.innerHTML = html;
        focusTitle();
        if (after) after();
    }

    function button(kind, action, label, extra, glyph) {
        var classes = kind === 'primary' ? 'ui-btn ui-btn--primary ui-btn--lg ui-btn--block'
            : kind === 'secondary' ? 'ui-btn ui-btn--lg ui-btn--block'
                : kind === 'ghost' ? 'ui-btn ui-btn--quiet ui-btn--lg ui-btn--block'
                    : 'ui-link';
        return '<button type="button" class="' + classes + '" data-welcome="' + action + '"' + (extra || '') + '>' +
            (glyph && RS.kit ? RS.kit.icon(glyph) + '<span>' + esc(label) + '</span>' : esc(label)) + '</button>';
    }

    function title(text) {
        return '<h1 class="solo-title welcome-title" id="welcome-step-title" tabindex="-1">' + esc(text) + '</h1>';
    }

    function body(text, id) {
        return '<p class="solo-lead welcome-body"' + (id ? ' id="' + id + '"' : '') + '>' + esc(text) + '</p>';
    }

    // iOS and Android without Ratspeak Core: Ratspeak's own host, minimal.
    function standaloneClient() {
        if (!window.RS) return null;
        if (RS.iosClient && RS.iosClient.standalone()) return RS.iosClient;
        if (RS.androidClient && RS.androidClient.standalone()) return RS.androidClient;
        return null;
    }

    function standalone() {
        return !!standaloneClient();
    }

    var GET_FACTS = [
        ['bell', 'Messages while it’s closed', 'You get them as they arrive.'],
        ['radio', 'Radios and nearby devices', 'Bluetooth, radios, and local Wi-Fi.'],
        ['key', 'Backups', 'Never lose your identity.']
    ];

    // i-update: what an existing user gets back with Ratspeak Core.
    var UPDATE_FACTS = [
        ['bell', 'Messages while it’s closed', 'They arrive as they’re sent.'],
        ['radio', 'Bluetooth, radios, and local Wi-Fi', 'Your nearby connections, back on.'],
        ['key', 'Backups', 'A recovery phrase for every identity.']
    ];

    // Before W1: no host runs until the skip. An existing user (an identity from a Ratspeak
    // that ran its own network) reads i-update.
    function getStep(existing) {
        getExisting = !!existing;
        render('get',
            title(existing ? 'Ratspeak now uses Ratspeak Core' : 'Get Ratspeak Core first') +
            body(existing ? 'Your messages and identities are right here. Ratspeak Core keeps them reachable while Ratspeak is closed.'
                : 'A free app that keeps you reachable, even while Ratspeak is closed.') +
            RS.kit.agreement.facts(existing ? UPDATE_FACTS : GET_FACTS, 'What Ratspeak Core adds') +
            '<div class="solo-actions">' +
                button('primary', 'get-network', 'Get Ratspeak Core') +
                button('ghost', 'get-skip', existing ? 'Keep using Ratspeak' : 'Use Ratspeak without it') +
            '</div>');
    }

    // "Sam", "Sam and Jo", "Sam, Jo, and Club radio", "Sam, Jo, and 2 more".
    function nameList(names) {
        if (names.length <= 1) return names[0] || '';
        if (names.length === 2) return names[0] + ' and ' + names[1];
        if (names.length === 3) return names[0] + ', ' + names[1] + ', and ' + names[2];
        return names[0] + ', ' + names[1] + ', and ' + (names.length - 2) + ' more';
    }

    // The one-time move: one action, no Not now.
    function moveStep(names) {
        var one = names.length <= 1;
        var moving = !!(RS.iosClient && RS.iosClient.state() && RS.iosClient.state().move &&
            RS.iosClient.state().move.phase === 'moving');
        render('move',
            title('Move to Ratspeak Core') +
            body((one ? 'Your identity stays' : 'Your identities stay') + ' reachable there, even while Ratspeak is closed. Nothing leaves this iPhone.') +
            RS.kit.agreement.facts([
                ['users', names.length ? nameList(names) : (one ? 'Your identity' : 'Your identities'),
                    one ? 'With its messages and contacts.' : 'With their messages and contacts.'],
                ['key', 'Backups', 'Save a recovery phrase there.'],
                ['message', 'Ratspeak stays the same', 'You keep messaging here.']
            ], 'What moves') +
            '<div class="solo-actions">' +
                button('primary', 'move', 'Move to Ratspeak Core', moving ? ' aria-busy="true" aria-disabled="true"' : '') +
            '</div>');
        moveNames = names;
    }

    // Its names come from Ratspeak's own host, which serves until the tap.
    function loadMoveNames() {
        Promise.resolve(RS.invoke('api_list_identities')).then(function(list) {
            var names = (Array.isArray(list) ? list : []).filter(function(id) { return id && typeof id === 'object'; })
                .sort(function(a, b) { return (b.is_active ? 1 : 0) - (a.is_active ? 1 : 0); })
                .map(function(id) { return String(id.display_name || '').trim(); })
                .filter(Boolean);
            if (step === 'move' && names.join('\n') !== moveNames.join('\n')) moveStep(names);
        }, function() {});
    }

    // W1
    function welcome() {
        restoring = false;
        render('welcome',
            title('Welcome to Ratspeak') +
            body('Private messages over the internet, radio, and nearby devices. No phone number or email needed.') +
            '<div class="solo-actions">' +
                button('primary', 'start', 'Get started') +
                button('ghost', 'restore', 'I already have an identity') +
            '</div>' +
            '<p class="welcome-note" id="welcome-restore-note" hidden>' +
                '<span class="ui-spin" aria-hidden="true"></span>' + esc(RESTORE_NOTE) +
            '</p>');
    }

    // ---- The agreement: three documents and one tick ----

    function web() {
        return !!(window.RS && RS.isWeb && RS.isWeb());
    }

    function agreementDocs() {
        return RS.legal && typeof RS.legal.agreement === 'function' ? RS.legal.agreement() : [];
    }

    function agreementPlan() {
        var plan = RS.kit.agreement.plan(agreementDocs(), agreement.accepted);
        if (plan.variant === 'rest') plan.variant = 'first';
        return plan;
    }

    // With no record of its own (a 'first' plan), this window never ran unless it kept a tour or the older note.
    function neverRun() {
        return !web() && !stored(TOUR_KEY) && !stored(COMPANION_KEY);
    }

    // What the gate owes at a ready host: '' for nothing, 'loading' until the record is read,
    // else 'existing' (never accepted here), 'first' (never run, on a host set up elsewhere)
    // or 'update'. A browser keeps its own record.
    function agreementDue() {
        if (!agreement.loaded) return 'loading';
        var variant = agreementPlan().variant;
        // Agreed in Ratspeak Core since this window read it: read it again before asking.
        if (variant && step !== 'agree' && step !== 'agree-gate' && Date.now() - agreement.readAt > AGREEMENT_FRESH_MS) {
            readAgreement();
            return 'loading';
        }
        if (variant === 'first') return neverRun() ? 'first' : 'existing';
        return variant || '';
    }

    // This app's record, and Ratspeak Core's: what was agreed to there is not asked again. It
    // answers with no host; the gate asks again once it is read.
    function readAgreement() {
        return Promise.resolve(RS.invoke('agreement_state')).then(function(reply) {
            var docs = agreementDocs();
            var own = reply && reply.accepted && typeof reply.accepted === 'object' ? reply.accepted : null;
            agreement.accepted = own;
            if (!reply || !reply.elsewhere || !agreementPlan().variant) return;
            var held = RS.kit.agreement.held(docs, own, reply.elsewhere);
            agreement.accepted = held;
            if (held && !agreementPlan().variant) return saveAgreement(held.documents).catch(function() {});
        }, function() {
            agreement.accepted = null;
        }).then(function() {
            agreement.loaded = true;
            agreement.readAt = Date.now();
            if (RS.hostState && RS.hostState.refresh) RS.hostState.refresh();
        });
    }

    function openAgreementDocument(changed, id) {
        return new Promise(function(resolve) {
            var sheet = RS.legal && typeof RS.legal.open === 'function' && RS.legal.open(id, {
                changed: changed,
                onClose: resolve
            });
            if (!sheet) {
                if (typeof showToast === 'function') showToast('This document could not be opened.', 'toast-error', 5000);
                resolve();
                return;
            }
            // Inside the gate, so its focus guard keeps the sheet, and above it; the guard took
            // focus back while the sheet was outside, so it goes to the sheet again.
            if (sheet.overlay && gate) {
                sheet.overlay.style.zIndex = '';
                sheet.overlay.classList.add('is-over-gate');
                gate.appendChild(sheet.overlay);
                try { sheet.sheet.focus({ preventScroll: true }); } catch (_) {}
            }
        });
    }

    function acceptAgreement(docs) {
        return saveAgreement(RS.kit.agreement.record(docs));
    }

    function saveAgreement(documents) {
        return Promise.resolve(RS.invoke('accept_agreement', { documents: documents })).then(function(reply) {
            agreement.accepted = (reply && reply.accepted) || { documents: documents };
            if (typeof renderSettingsAgreement === 'function') renderSettingsAgreement();
        });
    }

    // firstRun: between W1 and W2 or the restore, with Back; otherwise the gate at the first ready.
    function agreementStep(variant, firstRun) {
        var docs = agreementDocs();
        var plan = agreementPlan();
        var update = variant === 'update';
        // Someone who used Ratspeak before reads what changed since; a new person does not.
        var changed = update ? plan.updated : variant === 'existing'
            ? docs.filter(function(doc) { return !!doc.change; }).map(function(doc) { return doc.id; }) : [];
        step = firstRun ? 'agree' : 'agree-gate';
        show();
        root.dataset.step = step;
        RS.kit.agreement({
            root: root,
            variant: variant,
            rows: docs,
            updated: update ? plan.updated : [],
            kept: agreement.kept,
            lead: update ? RS.kit.agreement.updateLead(docs, plan.updated) : AGREEMENT_LEADS[variant],
            titleId: 'welcome-step-title',
            titleClass: 'welcome-title',
            back: firstRun,
            open: function(id) { return openAgreementDocument(changed, id); },
            agree: function() {
                return acceptAgreement(docs).then(firstRun ? afterFirstRunAgreement : finishOrTour);
            },
            onBack: welcome
        });
        focusTitle();
    }

    // W1's choices: the agreement first, until it is recorded.
    function choose(path) {
        if (agreementPlan().variant && !agreement.variant && Date.now() - agreement.readAt > AGREEMENT_FRESH_MS) {
            return readAgreement().then(function() { if (step === 'welcome') choose(path); });
        }
        agreement.path = path;
        var variant = agreementPlan().variant;
        if (!variant && !agreement.variant) return path === 'restore' ? restore() : nameStep();
        if (variant) agreement.variant = variant;
        agreementStep(agreement.variant, true);
    }

    function afterFirstRunAgreement() {
        // Set up in Ratspeak Core or the CLI while this step waited.
        if (identityReady) return finishOrTour();
        if (agreement.path !== 'restore') return nameStep();
        welcome();
        restore();
    }

    // W2
    function nameStep(error) {
        render('name',
            title('What’s your name?') +
            body('This is how people will see you.') +
            '<div class="ui-field welcome-field">' +
                '<label class="ui-label" for="welcome-name">Name</label>' +
                '<input type="text" id="welcome-name" class="ui-input" maxlength="32" placeholder="Optional" autocomplete="nickname" ' +
                    'autocapitalize="words" spellcheck="false" aria-describedby="welcome-name-hint welcome-name-error">' +
                '<p class="ui-help" id="welcome-name-hint">Anyone on the network can see it. Leave it blank to get one like Leaping Frog.</p>' +
                '<p class="ui-error" id="welcome-name-error" role="alert" hidden></p>' +
            '</div>' +
            '<div class="solo-actions">' +
                button('primary', 'create', 'Create identity') +
                button('text', 'back', 'Back') +
            '</div>',
            function() {
                var input = document.getElementById('welcome-name');
                input.value = savedName;
                input.addEventListener('input', function() {
                    savedName = input.value;
                    showNameError('');
                });
                if (error) showNameError(error);
                var touch = typeof isTouchDevice === 'function' && isTouchDevice();
                if (!touch) input.focus();
            });
    }

    function showNameError(text) {
        var error = document.getElementById('welcome-name-error');
        var input = document.getElementById('welcome-name');
        if (!error) return;
        error.textContent = text || '';
        error.hidden = !text;
        if (input) input.setAttribute('aria-invalid', text ? 'true' : 'false');
        if (text && input) {
            input.classList.remove('welcome-shake');
            void input.offsetWidth;
            input.classList.add('welcome-shake');
        }
    }

    // W3: the start screen. Rows run in the host's order (the identity, the
    // network, then its announce stamp), each shown at least STEP_MIN_MS; a
    // stamp still being made STAMP_SLOW_MS after its row started offers Continue.
    function startTimeline(now) {
        return {
            identity: 'active', network: 'pending', stamp: 'pending',
            activeAt: { identity: now, network: null, stamp: null },
            work: { identity: false, network: false, stamp: false },
            doneAt: null, slow: false, finished: false
        };
    }

    function tickTimeline(t, now) {
        if (t.finished) return t;
        for (var i = 0; i < START_ROWS.length; i++) {
            var row = START_ROWS[i];
            if (t[row] === 'done') continue;
            if (t[row] === 'pending') {
                t[row] = 'active';
                t.activeAt[row] = now;
            }
            if (!t.work[row] || now - t.activeAt[row] < STEP_MIN_MS) break;
            t[row] = 'done';
            if (row === 'stamp') t.doneAt = now;
        }
        t.slow = t.stamp === 'active' && !t.work.stamp && now - t.activeAt.stamp >= STAMP_SLOW_MS;
        if (t.stamp === 'done' && now - t.doneAt >= STEP_MIN_MS) t.finished = true;
        return t;
    }

    // How long until a row can change with no new work.
    function nextTick(t, now) {
        var at = t.stamp === 'done' ? t.doneAt : null;
        START_ROWS.forEach(function(row) { if (t[row] === 'active') at = t.activeAt[row]; });
        return at === null ? START_POLL_MS : Math.max(0, at + STEP_MIN_MS - now);
    }

    function stampSeconds(t, now) {
        if (t.stamp !== 'active' || t.work.stamp || now - t.activeAt.stamp < STAMP_SECONDS_MS) return '';
        return Math.floor((now - t.activeAt.stamp) / 1000) + ' s';
    }

    function stepHtml(row) {
        return '<li class="progress-step" id="welcome-start-' + row + '"><span class="progress-step-dot" aria-hidden="true"></span>' +
            '<span class="progress-step-label">' + esc(START_LABELS[row]) + '</span><span class="progress-step-meta"></span></li>';
    }

    function renderStart(t, now) {
        var said = [];
        START_ROWS.forEach(function(row) {
            var el = document.getElementById('welcome-start-' + row);
            if (!el) return;
            el.className = 'progress-step' + (t[row] !== 'pending' ? ' is-' + t[row] : '');
            var meta = el.querySelector ? el.querySelector('.progress-step-meta') : null;
            if (meta) meta.textContent = t[row] === 'done' ? 'Done' : (row === 'stamp' ? stampSeconds(t, now) : '');
            if (t[row] === 'done') said.push(START_LABELS[row] + ': done.');
        });
        var slow = !!t.slow;
        var lead = document.getElementById('welcome-start-lead');
        if (lead) lead.textContent = slow ? STAMP_SLOW_LEAD : START_LEAD;
        var wait = document.getElementById('welcome-start-wait');
        if (wait) wait.hidden = !slow;
        var note = document.getElementById('welcome-start-note');
        if (note) note.hidden = !slow;
        setLive(slow ? STAMP_SLOW_LEAD + ' You can continue.' : said.join(' '));
    }

    function stopStart() {
        if (!startRun) return;
        clearTimeout(startRun.timer);
        startRun = null;
    }

    // The start ends at All set, now or once Continue is chosen.
    function endStart() {
        stopStart();
        creating = false;
        if (typeof haptic === 'function') haptic('success');
        allSet();
    }

    function runStart(t) {
        var run = startRun = { timeline: t, timer: null, ready: false };
        function schedule(fn, ms) {
            if (startRun !== run) return;
            clearTimeout(run.timer);
            run.timer = setTimeout(fn, ms);
        }
        function settle() {
            if (startRun !== run) return;
            var now = Date.now();
            tickTimeline(t, now);
            renderStart(t, now);
            if (t.finished) { endStart(); return; }
            if (t.work.stamp || !run.ready) { schedule(settle, nextTick(t, now)); return; }
            schedule(poll, START_POLL_MS);
        }
        function poll() {
            if (startRun !== run) return;
            RS.invoke('api_startup_progress').then(function(data) {
                if (startRun !== run) return;
                var stamp = data && data.stamp && data.stamp.state;
                if (data && data.stage === 'ready') t.work.stamp = stamp !== 'working';
                settle();
            }, function() { schedule(poll, 500); });
        }
        run.hostReady = function() {
            run.ready = true;
            t.work.network = true;
            poll();
        };
        run.stamp = function(state) {
            if (run.ready && state && state !== 'working') t.work.stamp = true;
            settle();
        };
        run.settle = settle;
        settle();
        return run;
    }

    function create() {
        if (creating) return;
        creating = true;
        render('creating',
            title('Starting Ratspeak') +
            body(START_LEAD, 'welcome-start-lead') +
            '<ol class="progress-steps is-running" id="welcome-start-steps">' + START_ROWS.map(stepHtml).join('') + '</ol>' +
            '<div class="solo-actions" id="welcome-start-wait" hidden>' + button('primary', 'stamp-continue', 'Continue') + '</div>' +
            '<p class="solo-foot" id="welcome-start-note" hidden>' + esc(STAMP_SLOW_NOTE) + '</p>');
        var run = runStart(startTimeline(Date.now()));
        var ready = RS.invoke('api_setup_create', { displayName: savedName.trim() }).then(function(result) {
            if (!result || result.ok !== true) throw new Error((result && result.error) || 'create failed');
            createdName = result.display_name || savedName.trim();
            run.timeline.work.identity = true;
            run.settle();
            return RS.invoke('api_setup_restart').catch(function() {});
        }).then(function() {
            return new Promise(function(resolve, reject) {
                createTimer = setTimeout(function() { reject(new Error('timeout')); }, CREATE_TIMEOUT_MS);
                RS.hostState.whenReady().then(resolve);
            });
        });
        ready.then(function() {
            clearTimeout(createTimer);
            if (startRun === run) run.hostReady();
        }, function(err) {
            clearTimeout(createTimer);
            stopStart();
            creating = false;
            if (typeof haptic === 'function') haptic('error');
            var refused = err && err.code === 'bad_request' && err.message;
            nameStep(refused || 'Couldn’t create your identity. Try again.');
        });
    }

    function savePhrase() {
        return RS.invoke('api_list_identities').then(function(list) {
            var made = (list || []).filter(function(ident) { return ident && ident.is_active; })[0];
            if (made) return RS.recoveryPhrase.save(made, function() { connectStep('tour'); });
        }, function(err) {
            showToast((err && err.message) || 'Could not reveal phrase', 'toast-error', 3000);
        });
    }

    // W4
    function allSet() {
        store(TOUR_KEY, 'offered');
        var alone = standalone();
        render('done',
            title('You’re all set, ' + createdName) +
            body(alone ? 'Your identity is kept only on this device. Save its recovery phrase so you never lose it.'
                : 'Your identity is kept only on this device. Write down its recovery phrase in Ratspeak Core so you never lose it.') +
            '<div class="solo-actions">' +
                button('primary', 'continue', 'Connect via internet') +
                (alone ? button('secondary', 'save-phrase', 'Save recovery phrase')
                    : button('secondary', 'phrase', 'Show recovery phrase', '', 'external')) +
                button('text', 'skip', 'Skip tour') +
            '</div>');
    }

    // W5: a Ratspeak server, joined here. A row's state is the host's word once it has the connection.
    function serverItem(server) {
        var status = connect && connect.status;
        var tcp = status && (status.ways || []).filter(function(w) { return w && w.kind === 'tcp'; })[0];
        return tcp ? (tcp.items || []).filter(function(it) { return it && it.public_server_id === server.id; })[0] || null : null;
    }

    function serverState(server) {
        var item = serverItem(server);
        var local = connect && connect.joins[server.id];
        if (item && item.state === 'up') return 'up';
        // A join pressed again outranks the trouble the host last reported, until it reports again.
        if (local === 'joining' && connect.fresh[server.id]) return 'joining';
        if (local === 'failed') return 'failed';
        if (item && item.state === 'pending') return item.trouble_code ? 'failed' : 'joining';
        return local === 'joining' ? 'joining' : 'idle';
    }

    // Continue waits for a join started here, or any server or radio already on.
    function connectReady() {
        return !!connect && (Object.keys(connect.joins).length > 0 || connected(connect.status));
    }

    function connected(status) {
        return ((status && status.ways) || []).some(function(way) {
            return way && (way.kind === 'tcp' || way.kind === 'lora') && (way.items || []).some(function(item) {
                return item && (item.state === 'up' || item.state === 'pending');
            });
        });
    }

    function serverLabel(server, state) {
        return state === 'joining' ? 'Joining ' + server.name : state === 'up' ? 'Connected to ' + server.name : 'Join ' + server.name;
    }

    function serverTrail(state) {
        if (state === 'joining') return '<span class="trail"><span class="ui-spin" aria-hidden="true"></span>Joining…</span>';
        if (state === 'up') return '<span class="trail is-up">' + RS.kit.icon('check') + 'Connected</span>';
        if (state === 'failed') return '<span class="trail is-failed">Couldn’t connect</span>';
        return '<span class="trail is-join" aria-hidden="true">Join</span>';
    }

    function serverRow(server) {
        var state = serverState(server);
        return '<button type="button" class="ui-menu-item public-server-card--' + server.tone + '" data-welcome="join" data-server="' + server.id + '" ' +
            'aria-label="' + esc(serverLabel(server, state)) + '"><span class="net-mark is-gem" aria-hidden="true">' + RS.kit.icon('gem') + '</span>' +
            '<span class="lbl">' + esc(server.name) + '</span>' + serverTrail(state) + '</button>';
    }

    function connectError() {
        var failed = connect ? connect.order.slice().reverse().map(serverById).filter(function(s) { return s && serverState(s) === 'failed'; })[0] : null;
        return failed ? 'Couldn’t reach ' + failed.name + '. Try another server.' : '';
    }

    function serverById(id) {
        return SERVERS.filter(function(s) { return s.id === id; })[0] || null;
    }

    // mode: 'tour' (W6 follows), 'replay' (the same from Settings), or 'alone' (one server, from the network status).
    function connectStep(mode) {
        tour = mode;
        var where = typeof isCompactLayout === 'function' && isCompactLayout() ? 'in Menu.' : 'from your name, bottom left.';
        connect = { joins: {}, fresh: {}, order: [], status: null, said: {}, accepted: false, confirm: null };
        if (tour === 'tour') store(TOUR_KEY, 'connect');
        render('connect',
            (tour === 'alone' ? '' : '<p class="welcome-counter">1 of 2</p>') +
            title('Connect via internet') +
            body('Pick a Ratspeak server to reach people anywhere. You can change it later ' + where) +
            '<div class="ui-choices welcome-servers" role="group" aria-label="Ratspeak servers"><div class="ui-menu-caption">Run by Ratspeak</div>' +
                SERVERS.map(serverRow).join('') + '</div>' +
            '<p class="ui-error" id="welcome-connect-error" role="alert" hidden></p>' +
            '<div class="welcome-other">' + button('text', 'other', 'Other ways to connect in Ratspeak Core', '', 'external') +
                '<p class="ui-help">Radio, Bluetooth, or your own server</p></div>' +
            '<div class="solo-actions">' +
                button('primary', 'connect-continue', tour === 'alone' ? 'Done' : 'Continue', ' aria-disabled="true"') +
                button('text', 'skip', tour === 'tour' ? 'Skip tour' : 'Close') +
            '</div>');
        readStatus();
    }

    // Rows change in place, so focus stays on the row that was pressed.
    function paintConnect() {
        if (step !== 'connect' || !connect) return;
        SERVERS.forEach(function(server) {
            var row = root.querySelector('[data-server="' + server.id + '"]');
            if (!row) return;
            var state = serverState(server);
            var label = serverLabel(server, state);
            row.setAttribute('aria-label', label);
            var trail = row.querySelector('.trail');
            if (trail) trail.outerHTML = serverTrail(state);
            // Each row's change is said once, with its name.
            var said = state === 'failed' ? 'Couldn’t connect to ' + server.name : state === 'idle' ? '' : label;
            if (said && connect.said[server.id] !== said && (connect.joins[server.id] || state === 'up')) setLive(said);
            connect.said[server.id] = said;
        });
        var error = document.getElementById('welcome-connect-error');
        var words = connectError();
        if (error) { error.textContent = words; error.hidden = !words; }
        var go = root.querySelector('[data-welcome="connect-continue"]');
        if (go) go.setAttribute('aria-disabled', connectReady() ? 'false' : 'true');
    }

    function readStatus() {
        var model = typeof RS.netStatusModel === 'function' ? RS.netStatusModel() : null;
        if (model && model.status) {
            connect.status = model.status;
            paintConnect();
            return;
        }
        Promise.resolve(RS.invoke('api_network_status', {})).then(function(status) {
            if (connect && status) { connect.status = status; paintConnect(); }
        }, function() {});
    }

    function join(server, acceptLimits) {
        var id = server.id;
        connect.joins[id] = 'joining';
        connect.fresh[id] = true;
        connect.order = connect.order.filter(function(x) { return x !== id; }).concat([id]);
        paintConnect();
        var args = { id: id };
        if (acceptLimits) args.acceptLimits = true;
        var mine = connect;
        Promise.resolve(RS.invoke('join_official_server', args)).then(function() {
            if (connect !== mine) return;
            readStatus();
        }, function() {
            if (connect !== mine) return;
            mine.joins[id] = 'failed';
            if (typeof haptic === 'function') haptic('error');
            paintConnect();
        });
    }

    // Diamond's first join shows its limits, word for word as Ratspeak Core does.
    function confirmDiamond(server, trigger) {
        if (connect.confirm) return;
        var handle = RS.kit.dialog({
            title: 'Join Diamond?',
            closeButton: false,
            body: '<p>Diamond has stricter protection than Ruby and Emerald. It bans you if you have:</p>' +
                '<ul class="ui-dialog-points"><li>50 remote peers connected through you</li><li>More than 20 connections from the same IP address</li></ul>' +
                '<p>The first ban is 24 hours, the next is 7 days, and every one after that is 30 days. Staying within these limits brings it back down.</p>',
            foot: '<button type="button" class="ui-btn ui-btn--quiet" data-ui-close>Cancel</button><button type="button" class="ui-btn ui-btn--primary" data-diamond="join">Join</button>',
            onClose: function(value) {
                if (connect) connect.confirm = null;
                if (value === 'join' && connect) {
                    connect.accepted = true;
                    join(server, true);
                }
                if (trigger && trigger.isConnected) {
                    try { trigger.focus({ preventScroll: true }); } catch (_) {}
                }
            }
        });
        // Inside the gate, so the gate's focus guard keeps it, and above it.
        handle.modal.classList.add('is-over-gate');
        if (gate) gate.appendChild(handle.modal);
        handle.foot.querySelector('[data-diamond="join"]').addEventListener('click', function() { handle.close('join'); });
        try { handle.dialog.focus({ preventScroll: true }); } catch (_) {}
        connect.confirm = handle;
    }

    function chooseServer(trigger) {
        var server = serverById(trigger.getAttribute('data-server'));
        if (!server || !connect) return;
        var state = serverState(server);
        if (state === 'up' || state === 'joining') return;
        if (server.tone === 'diamond' && !connect.accepted && !serverItem(server)) return confirmDiamond(server, trigger);
        join(server, server.tone === 'diamond');
    }

    function connectContinue() {
        if (tour === 'alone') return finish();
        addStep('2 of 2');
    }

    // W6: the first person. Its codes and dialogs open above the gate.
    function addStep(counter) {
        endConnect();
        if (tour === 'tour') store(TOUR_KEY, 'add');
        var phone = typeof isTauriMobile === 'function' && isTauriMobile();
        render('add',
            (counter ? '<p class="welcome-counter">' + counter + '</p>' : '') +
            title('Add someone you know') +
            body(phone ? 'Scan each other’s codes, or trade addresses.' : 'Show them your code, or trade addresses.') +
            '<div class="ui-action-tiles welcome-people">' +
                tile('show-code', 'qr', 'Show my code', 'They scan it to message you.') +
                (phone ? tile('scan-code', 'camera', 'Scan their code', 'Or choose a photo of it.')
                    : tile('add-address', 'user-plus', 'Add their address', 'Paste the address they sent you.')) +
            '</div>' +
            '<div class="solo-actions">' + button('primary', 'tour-done', tour === 'replay' ? 'Done' : 'Go to Messages') + '</div>');
    }

    function tile(action, glyph, label, hint) {
        return '<button type="button" class="ui-action-tile" data-welcome="' + action + '"><span class="ui-tile" aria-hidden="true">' + RS.kit.icon(glyph) +
            '</span><span class="ui-action-tile-text"><span class="ui-action-tile-title">' + esc(label) + '</span><span class="ui-action-tile-hint">' + esc(hint) + '</span></span></button>';
    }

    function tourDone() {
        var replayed = tour === 'replay';
        endTour();
        if (!replayed && typeof switchView === 'function') switchView('message');
    }

    function endTour() {
        if (tour !== 'alone') store(TOUR_KEY, 'done');
        finish();
    }

    // Set up in Ratspeak Core first: the tour once, in a window that never ran and holds nobody yet.
    // With a connection already on, only W6. The screen before it stays until this answers; true when it moved on.
    function offerTour() {
        var from = step;
        if (!neverRun()) return Promise.resolve(false);
        return Promise.all(['api_contacts', 'api_lxmf_conversations', 'api_network_status'].map(function(name) {
            return RS.invoke(name, {});
        })).then(function(replies) {
            if (step !== from) return true;
            if (replies.slice(0, 2).some(function(rows) { return Array.isArray(rows) && rows.length > 0; })) {
                store(TOUR_KEY, 'done');
                return false;
            }
            if (RS.hostState && RS.hostState.engage) RS.hostState.engage();
            tour = 'tour';
            if (connected(replies[2])) addStep('');
            else connectStep('tour');
            return true;
        }, function() { return false; });
    }

    function finishOrTour() {
        return offerTour().then(function(moved) { if (!moved) finish(); });
    }

    // What W6 opened goes with it.
    function closeOver() {
        if (step !== 'add' || !gate) return;
        Array.prototype.forEach.call(gate.querySelectorAll('.ui-modal.open'), function(modal) {
            if (typeof modal._ratspeakDismiss === 'function') modal._ratspeakDismiss();
        });
    }

    function endConnect() {
        if (connect && connect.confirm) connect.confirm.close(null);
        connect = null;
    }

    // Ask Ratspeak Core to open a place. A window that is not attached yet
    // gets it once it is: open it, then keep asking for a few seconds.
    function handoff(route, arg) {
        var android = typeof isAndroid === 'function' && isAndroid();
        function send() {
            return RS.invoke('request_app_route', { args: { app: 'network_app', route: route, arg: arg } })
                .then(function(reply) { return !!(reply && reply.delivered); }, function() { return false; });
        }
        function retry(left) {
            return send().then(function(delivered) {
                if (delivered || left <= 0) return delivered;
                return new Promise(function(resolve) { setTimeout(resolve, 500); }).then(function() { return retry(left - 1); });
            });
        }
        if (android) {
            return Promise.resolve(RS.openNetworkApp()).then(function() { return retry(20); });
        }
        return send().then(function(delivered) {
            if (delivered) return true;
            return Promise.resolve(RS.openNetworkApp()).then(function() { return retry(20); });
        });
    }

    // The one place every crossing leaves Ratspeak; in standalone it opens the sheet instead.
    RS.openNetworkRoute = function(route, arg) {
        if (standalone()) return standaloneClient().crossing(route, arg);
        return handoff(route, arg);
    };

    function restore() {
        // Standalone has no restore here: the sheet says where it is.
        if (standalone()) {
            standaloneClient().crossing('setup', 'restore');
            return;
        }
        restoring = true;
        var note = document.getElementById('welcome-restore-note');
        if (note) note.hidden = false;
        setLive(RESTORE_NOTE);
        handoff('setup', 'restore');
    }

    function showPhrase() {
        handoff('identity', 'backup');
    }

    function finish() {
        endConnect();
        closeOver();
        step = null;
        hide();
        if (RS.hostState && RS.hostState.refresh) RS.hostState.refresh();
    }

    function onClick(event) {
        var trigger = event.target && event.target.closest ? event.target.closest('[data-welcome]') : null;
        if (!trigger || !root.contains(trigger)) return;
        event.preventDefault();
        if (trigger.getAttribute('aria-disabled') === 'true') return;
        switch (trigger.dataset.welcome) {
            case 'start': return choose('start');
            case 'restore': return choose('restore');
            // W2's Back returns to the agreement when this run passed through it.
            case 'back': return agreement.variant ? choose('start') : welcome();
            case 'create': return create();
            case 'continue': return connectStep('tour');
            case 'phrase': return showPhrase();
            case 'save-phrase': return savePhrase();
            case 'skip': return endTour();
            case 'show-code': return openActiveIdentityContactCard();
            case 'scan-code': return openContactQrScanner();
            case 'add-address': return openAddContactDialog();
            case 'tour-done': return tourDone();
            case 'stamp-continue': return endStart();
            case 'join': return chooseServer(trigger);
            case 'other': return RS.openNetworkRoute('connections', null);
            case 'connect-continue': return connectContinue();
            case 'get-network': return (RS.iosClient || RS.androidClient) && (RS.iosClient || RS.androidClient).getNetwork();
            case 'get-skip': return RS.iosClient && RS.iosClient.warning(getExisting);
            case 'move':
                trigger.setAttribute('aria-busy', 'true');
                trigger.setAttribute('aria-disabled', 'true');
                return RS.iosClient && RS.iosClient.startMove();
        }
    }

    function onKey(event) {
        if (!step || !root || root.hidden) return;
        // The Diamond confirm and the documents handle their own keys.
        if (connect && connect.confirm) return;
        if (gate && gate.querySelector('.ui-modal.open')) return;
        if (event.key === 'Enter') {
            var primary = step === 'welcome' ? 'start' : step === 'name' ? 'create' : step === 'done' ? 'continue'
                : step === 'connect' ? 'connect-continue' : step === 'add' ? 'tour-done' : null;
            var target = event.target;
            if (!primary || (target && target.tagName === 'BUTTON' && root.contains(target))) return;
            event.preventDefault();
            var control = root.querySelector('[data-welcome="' + primary + '"]');
            if (control) control.click();
        } else if (event.key === 'Escape' && step === 'name') {
            event.preventDefault();
            if (agreement.variant) choose('start');
            else welcome();
        } else if (event.key === 'Escape' && step === 'agree') {
            event.preventDefault();
            welcome();
        }
    }

    if (root) {
        root.addEventListener('click', onClick);
        document.addEventListener('keydown', onKey);
    }

    // Ratspeak Core finished the connect step (or it was skipped).
    function tourReturned(payload) {
        if (payload && payload.route === 'welcome' && payload.arg === 'back') return restoreAbandoned();
        if (!payload || payload.route !== 'tour') return;
        store(TOUR_KEY, 'done');
        if (payload.arg !== 'announce' || step !== null) return;
        if (RS.hostState && RS.hostState.engage) RS.hostState.engage();
        tour = 'tour';
        addStep('2 of 2');
    }
    if (!web()) Promise.resolve(RS.listen('app_route', tourReturned)).catch(function() {});
    // W5's rows follow the host's word on each server.
    if (!web()) Promise.resolve(RS.listen('network_status', function(status) {
        if (step === 'connect' && connect && status) {
            connect.status = status;
            connect.fresh = {};
            paintConnect();
        }
    })).catch(function() {});

    // Ratspeak Core's restore was left with Back to Ratspeak: W1 again, without the note.
    function restoreAbandoned() {
        if (step !== 'welcome') return;
        restoring = false;
        var note = document.getElementById('welcome-restore-note');
        if (note) note.hidden = true;
        setLive('');
        focusTitle();
    }

    if (!web() && RS.hostState && RS.hostState.whenReady) {
        RS.hostState.whenReady().then(function() { if (step === null) offerTour(); });
    }

    window.RS = window.RS || {};
    RS.welcome = {
        active: function() { return step !== null; },
        // Which host states the welcome keeps showing over.
        holds: function(key) {
            return step !== null && HOLD_STATES.indexOf(key) !== -1;
        },
        enter: function() {
            if (step === null || step === 'get' || step === 'move') welcome();
        },
        // iOS: the get screen or the move, in the gate's card, before any host state.
        ios: function(kind, state) {
            if (kind === 'get') {
                var existing = !!(state && state.standalone && state.standalone.existing);
                if (step !== 'get' || getExisting !== existing) getStep(existing);
                return;
            }
            if (step !== 'move') {
                moveStep([]);
                loadMoveNames();
            } else {
                moveStep(moveNames);
            }
        },
        leaveIos: function() {
            if (step === 'get' || step === 'move') {
                step = null;
                hide();
            }
        },
        leave: function() {
            if (step !== null && !creating) {
                endConnect();
                closeOver();
                step = null;
                hide();
            }
        },
        hostChanged: function(key, payload) {
            // Set up in Ratspeak Core or the CLI while this one waited.
            var active = key === 'ready' && payload && payload.identity && payload.identity.active;
            identityReady = !!active;
            if (active && !creating && (step === 'welcome' || step === 'name')) {
                finishOrTour();
            }
        },
        focusables: function() {
            if (!root || root.hidden) return [];
            return Array.prototype.filter.call(root.querySelectorAll('button, input'), function(control) {
                return !control.hidden && !control.disabled;
            });
        },
        // Over the app, from Settings (the tour) or the network status ('alone'); nothing is created.
        replay: function(mode) {
            // The gate first, so the step's title can take focus once it shows.
            if (RS.hostState && RS.hostState.engage) RS.hostState.engage();
            connectStep(mode || 'replay');
        },
        // The host's announce_stamp: the start screen's last row follows it.
        stampChanged: function(data) {
            if (startRun && startRun.stamp) startRun.stamp(data && data.state);
        },
        agreementDue: agreementDue,
        // Before you continue or Updated policies, in the gate's card; false when nothing is due.
        agreement: function() {
            var due = agreementDue();
            if (!due || due === 'loading') return false;
            if (step !== 'agree-gate') agreementStep(due, false);
            return true;
        },
        TOUR_KEY: TOUR_KEY,
        COMPANION_KEY: COMPANION_KEY
    };
    // A browser has no first run or tour: only the agreement's gate.
    if (web()) ['enter', 'replay', 'stampChanged'].forEach(function(name) { delete RS.welcome[name]; });

    // W6's dialogs open from the app's own code, so the kit puts them in the gate.
    if (RS.kit && gate) RS.kit.dialogHost = function() { return step === 'add' ? gate : null; };

    // The gate may have met an identity-less host before this script ran.
    if (!web() && RS.hostState && RS.hostState.current && RS.hostState.current() === 'identity_needed') {
        welcome();
        if (RS.hostState.engage) RS.hostState.engage();
    }

    // The documents load after this script, so the first read waits for every script.
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', readAgreement);
    else readAgreement();
})();
