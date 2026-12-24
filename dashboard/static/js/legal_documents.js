/* Ratspeak legal and support documents bundled for offline access.
 * Keep this snapshot aligned with the canonical copies at ratspeak.org.
 * A document's version is its effective date; the first-run agreement asks
 * again for any document whose version is newer than the one accepted.
 * Each reads as a plain document: its effective date, a short introduction,
 * then headed sections of paragraphs and lists, with Contact last.
 */
(function() {
    'use strict';

    window.RS = window.RS || {};

    var URLS = Object.freeze({
        privacy: 'https://ratspeak.org/privacy.html',
        terms: 'https://ratspeak.org/terms.html',
        guidelines: 'https://ratspeak.org/community-guidelines.html',
        support: 'https://ratspeak.org/support.html',
        licenses: 'https://docs.ratspeak.org/docs/reference/licenses'
    });

    function mail(subject) {
        return '<button type="button" class="rs-legal-inline-link" data-legal-email="' + subject + '">mail@ratspeak.org</button>';
    }

    var DOCUMENTS = Object.freeze({
        privacy: {
            title: 'Privacy Policy',
            summary: 'What leaves your device, and when.',
            version: '2026-11-29',
            changes: {
                lead: 'It now covers the camera, the public map, and update checks.',
                summary: 'This version says when the apps use the camera, how a radio you choose to show on the public map shares an approximate location, and what Check for updates asks GitHub. Each happens only when you turn it on.'
            },
            intro: 'This policy explains what the Ratspeak and Ratspeak Core apps keep on your device and when information leaves it. Ratspeak does not require an account, phone number, analytics profile, or advertising identifier.',
            url: URLS.privacy,
            content: `
                <section><h2>Summary</h2><ul><li><strong>No Ratspeak account.</strong> Your identity and conversation database are created and stored on your device.</li><li><strong>No app tracking.</strong> Ratspeak and Ratspeak Core do not include advertising SDKs, cross-app tracking, or app analytics.</li><li><strong>Encrypted direct messages.</strong> Direct LXMF messages are end-to-end encrypted for their intended recipient.</li><li><strong>Channels are different.</strong> A channel hub forwards and can read channel messages. Independent hubs have their own operators and policies.</li></ul></section>
                <section><h2>What this policy covers</h2><p>This policy applies to the Ratspeak and Ratspeak Core apps, ratspeak.org, and services explicitly operated by Ratspeak LLC. It does not govern independently operated Reticulum infrastructure, channel hubs, websites, or other third-party services. Those operators may process network data under their own terms and policies.</p><p>The apps are clients for a decentralized network. Relays, interfaces, propagation nodes, and channel hubs may be run by independent third parties. Ratspeak LLC does not own, operate, moderate, or control them unless a service is clearly identified as an official Ratspeak service.</p><p>When this policy says “Ratspeak,” “we,” or “us,” it means Ratspeak LLC.</p></section>
                <section><h2>Ratspeak Core</h2><p>Ratspeak Core is the app that keeps you connected. It holds your identities and their data on your device and runs your connections to the network. Ratspeak and other Ratspeak apps on the same device work through it directly, without passing anything through Ratspeak LLC. With Web access, a browser you approve can use Ratspeak through Ratspeak Core. Web access is off unless you turn it on.</p><p>If you use Ratspeak without Ratspeak Core, Ratspeak keeps this data itself. Moving to Ratspeak Core transfers it on your device, without passing through Ratspeak LLC.</p></section>
                <section><h2>The VPN on iPhone and iPad</h2><p>On iPhone and iPad, iOS keeps Ratspeak Core connected through a VPN configuration, which iOS asks you to allow the first time you turn it on. Only Ratspeak’s own private network addresses are routed to it: apps on your device use them to reach the computers you pair with Ratspeak Core, such as opening a computer’s Ratspeak Core page in Safari. Your browsing and the rest of your device’s internet traffic never go through it, so Ratspeak Core does not see, collect, or log that traffic. You can remove the VPN in iOS Settings. Ratspeak Core then stays off until you turn it on again.</p><p>The VPN is handled by Ratspeak Core on your device, not by a Ratspeak server, and what it carries is end-to-end encrypted to the computers you pair. We don’t collect it, and we never sell it, use it for any other purpose, or disclose it to third parties.</p></section>
                <section><h2>Information stored on your device</h2><p>Depending on the features you use, the apps store information locally such as:</p><ul><li>Reticulum and LXMF identities, keys, addresses, and display names</li><li>Contacts, trust decisions, blocked peers, paths, and peer observations</li><li>Messages, attachments, voice messages, channel history, game state, and call history</li><li>Interface, Offline Inbox, theme, accessibility, privacy, and channel settings</li><li>Diagnostic and activity information shown inside the apps</li></ul><p>This local information is not automatically uploaded to Ratspeak LLC. Anyone with access to your unlocked device, device backup, exported identity, or recovery material may be able to access some of it. Protect your device and recovery material.</p></section>
                <section><h2>Logs on your device</h2><p>Ratspeak and Ratspeak Core record limited technical events, such as a connection starting or failing. On phones and tablets, these go to the device’s own system log. On computers, they are written to a log file only while Diagnostic log is turned on in Ratspeak Core’s settings, and the file is kept to a fixed size. These logs stay on your device: the apps never send them to Ratspeak LLC or anyone else. If you share a log with us for support, we receive only what you choose to send.</p></section>
                <section><h2>Direct messages</h2><p>Ratspeak uses Reticulum and LXMF to route direct communications. Message content is encrypted for the destination identity, but network participants may observe limited routing and timing information needed to deliver traffic. Recipients receive their own copy and may retain, copy, or share it. Ratspeak cannot recall content from a recipient or their backups.</p></section>
                <section><h2>Calls and voice messages</h2><p>Audio is processed when you choose to place or answer a call or record a voice message. Live call traffic is transported over the network, and voice messages are delivered like other message content. Ratspeak does not use microphone audio for advertising or analytics.</p></section>
                <section><h2>Camera</h2><p>The apps use the camera only when you choose to: to take a photo or video to send in a message, or to scan a QR code, such as a contact’s card or, in Ratspeak Core on iPhone and iPad, a computer you add. QR codes are read on your device. A photo or video you take goes only to the conversation you send it in, end-to-end encrypted like the rest of the message. Ratspeak LLC doesn’t receive or collect anything from your camera.</p></section>
                <section><h2>Location and the public map</h2><p>Ratspeak Core can show a radio you’ve added on public maps of the network, but only if you turn on Display on public map in that radio’s settings and confirm. You then enter its position yourself, or tap Use current location, which asks your device once for its approximate position, if you allow it. The apps don’t read your location at any other time and never track it. The position is rounded to about 100 meters and stays as you set it until you change it.</p><p>While that switch is on, Ratspeak Core announces the radio’s name (your display name), its radio settings, and that rounded position to the network. Like any announce, it’s public: anyone on the network can receive it, and public maps, such as the one on ratspeak.org, show radios that announce a position. Turn the switch off to stop. Ratspeak Core doesn’t send your location anywhere else, including to Ratspeak LLC, and the Ratspeak app never asks for it.</p><p>On Android 11 and older, Android allows Bluetooth scanning only with the location permission, so Ratspeak Core asks for it to find radios nearby. It doesn’t read your position for that.</p></section>
                <section><h2>Servers, relays, and the Offline Inbox</h2><p>Ratspeak LLC runs servers you can join from the app to reach people over the internet. A server you connect to, whether Ratspeak’s or an independent operator’s, processes your device’s IP address and the encrypted traffic it relays, and the address may appear in its operational logs. It cannot read your direct messages.</p><p>The Offline Inbox is a propagation node that can temporarily store encrypted LXMF payloads so a recipient can retrieve them later. Ratspeak LLC operates some propagation nodes listed in the app’s node directory. Unless you choose an Offline Inbox yourself, Ratspeak picks one for each identity automatically, and it may be one of these. A message waiting there stays encrypted for its recipient. Those nodes may process encrypted payloads and the protocol metadata needed to queue, route, limit abuse, and expire traffic. Where an interface uses IP networking, the node can also process the connecting IP address and it may appear in operational logs. Independent propagation nodes are controlled by their own operators.</p><p>Ratspeak-operated propagation nodes are not intended to read the content of end-to-end encrypted direct messages or use network addresses to profile users. Queued traffic is removed as it is delivered, expires, or is removed under operational limits. Exact network copies may also exist on independently operated infrastructure outside our control.</p></section>
                <section><h2>Public and shared channels</h2><p><strong>Channel messages do not have the same privacy model as direct messages.</strong> A channel hub forwards and can read messages submitted to its channels. Other channel participants may also retain or redistribute them.</p><p>Unless a hub is clearly labeled as an official Ratspeak hub, it is independently operated. Ratspeak LLC does not select its participants, review all content, guarantee its availability, or control its moderation and retention practices. Independent hubs may expose you to offensive, misleading, harmful, or illegal content. You can leave a hub, block participants locally, and report safety concerns from the app.</p><p>Ratspeak does not currently operate a public channel hub. If we begin doing so, official hubs will be clearly identified and their moderation rules will be published. A hub merely appearing in discovery does not make it an official Ratspeak service or an endorsement by Ratspeak.</p></section>
                <section><h2>Checking for updates</h2><p>On computers, each app has Check for updates in its settings. It checks only when you tap it and confirm: the app then asks GitHub for its latest release, and Ratspeak also for Ratspeak Core’s, and compares them with the versions you have, on your device. GitHub sees your IP address and ordinary request details, as any website does, under its own privacy policy. The request carries nothing about your identities, contacts, or messages, and nothing goes to Ratspeak LLC. On phones and tablets, the apps don’t check: the App Store or Google Play updates them, or you install a newer version yourself.</p></section>
                <section><h2>Website, downloads, and support</h2><p>Ratspeak.org uses Vercel Web Analytics to measure aggregate website usage, including pages and routes visited, referrers, country, browser, operating system, and device type. This website measurement is separate from the Ratspeak apps and is not linked to your Ratspeak identity, contacts, messages, or in-app activity.</p><p>Vercel and our website hosting and security providers may also process ordinary request information such as IP address, time, requested page, browser details, and security signals to deliver, measure, and protect the site. We do not use this information to build advertising profiles.</p><p>If you email mail@ratspeak.org, submit a safety report, or send beta feedback, we receive the information you choose to provide, your email address, and related correspondence. Channel reports are prepared for your review and are not sent automatically.</p></section>
                <section><h2>Device permissions</h2><p>Ratspeak and Ratspeak Core request platform permissions only when needed for a feature. Depending on your device, these can include local network access, Bluetooth, microphone, camera, approximate location for Ratspeak Core’s public map, photos or files for attachments and exports, notifications, and on iPhone and iPad, the VPN configuration Ratspeak Core runs in. You can change permissions in system settings, although the related feature may stop working.</p></section>
                <section><h2>Alerts</h2><p>Message and call alerts are created and shown on your device. Ratspeak and Ratspeak Core don’t use Apple’s or Google’s push notification services, so nothing about your messages or calls passes through them. On iPhone and iPad, Ratspeak Core shows the alerts for Ratspeak. Call alerts show the caller’s name unless you turn on Hide callers in Ratspeak.</p></section>
                <section><h2>Retention, deletion, and security</h2><p>Local app data remains until you delete it through Ratspeak or Ratspeak Core, or clear application data. Whether uninstalling removes it depends on the operating system and installation method; device backups may retain copies. Deleting local data does not delete copies already delivered to other people or stored by independent infrastructure.</p><p>Support correspondence and safety reports are retained only as reasonably needed to respond, protect users, document action, and meet legal obligations. You may ask us to delete support information associated with your email, subject to safety, fraud-prevention, and legal retention needs. Official node data follows operational expiry and capacity limits.</p><p>We use technical and organizational safeguards appropriate to the information we operate, but no device, radio link, network, or storage system is perfectly secure.</p></section>
                <section><h2>Your choices and controls</h2><ul><li>Use Ratspeak without creating a centralized Ratspeak account.</li><li>Choose your connections and Offline Inbox, or operate compatible infrastructure.</li><li>Decline optional permissions or public-channel access.</li><li>Block peers, leave channels, and prepare a report for safety review.</li><li>Delete local conversations, channel history, contacts, identities, or app data using the available controls.</li><li>Contact us to access or delete information you intentionally sent to Ratspeak support.</li></ul></section>
                <section><h2>Age eligibility</h2><p>Ratspeak is intended for adults age 18 and older and is not designed for children. We do not knowingly collect personal information from children through official Ratspeak services. If you believe a child provided information to an official service, contact us so we can investigate and delete it where appropriate.</p></section>
                <section><h2>Changes to this policy</h2><p>We may update this policy as Ratspeak and its official services change. Material changes will receive a new effective date and, when appropriate, an in-app notice.</p></section>
                <section><h2>Contact</h2><p>For privacy, safety, or legal questions and requests, email ${mail('Ratspeak privacy request')}. Tell us what you need and which Ratspeak service is involved.</p></section>
            `
        },
        terms: {
            title: 'Terms of Use',
            summary: 'What you agree to.',
            version: '2026-11-22',
            changes: {
                lead: 'They now cover Ratspeak Core as well as Ratspeak.',
                summary: 'This version covers Ratspeak Core as well as Ratspeak, and you now agree to these Terms in the app, instead of through the public-channel notice. The rules themselves have not changed.'
            },
            intro: 'These terms cover the Ratspeak and Ratspeak Core apps and services expressly operated by Ratspeak LLC. The wider Reticulum network is decentralized and includes infrastructure we do not control.',
            url: URLS.terms,
            content: `
                <section><h2>Your agreement with Ratspeak</h2><p>By installing or using Ratspeak or Ratspeak Core, agreeing when either app asks you to, or using an official Ratspeak service, you agree to these Terms and the <button type="button" class="rs-legal-inline-link" data-legal-document="guidelines">Community Guidelines</button>. If you do not agree, do not use the affected feature or service.</p></section>
                <section><h2>Eligibility</h2><p>You must be at least 18 years old and legally able to agree to these Terms. Ratspeak and Ratspeak Core are not designed or offered for use by children.</p></section>
                <section><h2>Beta and pre-release software</h2><p>Pre-release versions are provided for evaluation and may be incomplete, unstable, or incompatible with later versions. They may lose local data, use additional battery or network resources, or contain security and reliability defects. Back up important identity material and do not rely on beta software for emergency, life-safety, or legally required communications.</p><p>Beta feedback you intentionally send may be used to diagnose and improve Ratspeak. Do not include secrets or third-party personal information unless it is necessary for the report.</p></section>
                <section><h2>A decentralized network</h2><p>Ratspeak and Ratspeak Core are clients that can communicate over Reticulum. Much of that network is built and operated by other people. We do not promise that a path, peer, node, radio interface, propagation node, or hub is safe, lawful, available, accurate, or operated by the person it claims to be.</p><p>Independent infrastructure is not a Ratspeak service. A relay, interface, propagation node, or channel hub is not operated, endorsed, or moderated by Ratspeak LLC unless it is clearly identified as official.</p><p>You are responsible for choosing infrastructure, complying with radio, spectrum, export, privacy, and communications laws that apply to you, and understanding the capabilities and limits of your equipment.</p></section>
                <section><h2>Public and shared channels</h2><p>Public channels may contain content from strangers and may be hosted on independent infrastructure. The hub can read messages submitted to it. Independent operators decide their own access, moderation, retention, and availability practices.</p><p>Discovery or display inside Ratspeak or Ratspeak Core does not mean Ratspeak LLC operates, verifies, recommends, or endorses a hub or its content. Future official Ratspeak hubs will be clearly labeled and governed by published rules. You can leave, block a participant locally, and report a safety concern, but we may be unable to remove content from an independent hub.</p></section>
                <section><h2>Acceptable use</h2><p>You may not use Ratspeak, Ratspeak Core, or an official Ratspeak service to:</p><ul><li>Threaten violence, stalk, harass, promote hateful attacks, or encourage self-harm</li><li>Abuse, exploit, coerce, or endanger another person</li><li>Share intimate material without consent, expose private information, or steal credentials</li><li>Distribute malware, phishing, scams, spam, or traffic intended to disrupt a network or device</li><li>Impersonate another person or falsely present an independent service as an official Ratspeak service</li><li>Infringe intellectual-property or other legal rights</li><li>Evade access controls, abuse limits, moderation, or safety measures</li><li>Violate applicable law or facilitate another person’s violation</li></ul><p>The <button type="button" class="rs-legal-inline-link" data-legal-document="guidelines">Community Guidelines</button> describe the full standard of conduct.</p></section>
                <section><h2>Your content</h2><p>You retain the rights you have in content you send. You grant recipients and the infrastructure you intentionally use the limited technical permission needed to receive, relay, queue, display, and store that content. You are responsible for your content, your backups, your exported identities, and the people or infrastructure with whom you share it.</p><p>Once content is delivered, other people or independent systems may retain it. Deleting your local copy or account-free identity does not recall their copies.</p></section>
                <section><h2>Reports, blocking, and enforcement</h2><p>Ratspeak provides local blocking and a way to prepare reports to mail@ratspeak.org. Nothing is sent without your review. We can investigate app conduct and official services, restrict access to official services, remove an official listing, or contact an appropriate operator when warranted.</p><p>Independent hub operators control their hubs. We cannot guarantee they will respond or remove content. Reports made in bad faith, intended to harass, or containing knowingly false information violate these Terms.</p></section>
                <section><h2>Changes to features and services</h2><p>We may change, suspend, or discontinue a beta feature or official service; change operational limits; or require a newer app version when reasonably needed for safety, security, interoperability, or maintenance. The decentralized network may continue independently of Ratspeak LLC.</p></section>
                <section><h2>Open-source components</h2><p>Source code and third-party components are licensed under the licenses included with their respective repositories or distributions. Those licenses govern your rights to copy, modify, and redistribute that code. These Terms govern your use of official Ratspeak services and do not replace applicable open-source licenses.</p></section>
                <section><h2>Service limits</h2><p>To the extent permitted by law, Ratspeak, Ratspeak Core, and official beta services are provided “as is” and “as available,” without promises that delivery, routing, identity claims, moderation, discovery, or storage will be uninterrupted or error-free. Ratspeak and Ratspeak Core are not emergency services.</p><p>To the extent permitted by law, Ratspeak LLC is not responsible for content, conduct, infrastructure, outages, or data practices of independent network operators or users. Nothing in these Terms excludes rights or remedies that cannot lawfully be excluded.</p></section>
                <section><h2>Changes to these Terms</h2><p>We may update these Terms as the apps and official services change. A material update will receive a new effective date and, where appropriate, a new in-app acceptance request.</p></section>
                <section><h2>Contact</h2><p>For questions about these Terms, email ${mail('Ratspeak terms')}. Include the feature or official service involved.</p></section>
            `
        },
        guidelines: {
            title: 'Community Guidelines',
            summary: 'How to treat people.',
            version: '2026-11-22',
            changes: {
                lead: 'They now name both apps, Ratspeak and Ratspeak Core.',
                summary: 'This version names both Ratspeak apps, Ratspeak and Ratspeak Core. The guidelines themselves have not changed.'
            },
            intro: 'These guidelines set out acceptable conduct in the Ratspeak apps and on official Ratspeak services. They also explain what Ratspeak can and cannot do on independently operated infrastructure.',
            url: URLS.guidelines,
            content: `
                <section><h2>Where these guidelines apply</h2><p>These Guidelines apply to your use of the Ratspeak apps, Ratspeak and Ratspeak Core, and official Ratspeak services. They also describe the standard we use when evaluating reports and deciding whether infrastructure should appear in an official Ratspeak directory.</p><p>Independent channel hubs and other Reticulum infrastructure are run by their own operators. Ratspeak LLC cannot continuously monitor, moderate, or remove content from systems it does not control.</p><p>The Ratspeak apps are intended for adults age 18 and older.</p></section>
                <section><h2>Respect other people</h2><p>Communicate without coercion, targeted abuse, or deception. Respect another person’s privacy, boundaries, identity, and decision to disengage. A decentralized network does not make harmful conduct consequence-free.</p></section>
                <section><h2>Content and conduct we do not allow</h2><ul><li><strong>Violence and targeted harm:</strong> credible threats, coordination of violence, stalking, or encouragement of self-harm.</li><li><strong>Harassment and hateful conduct:</strong> sustained abuse, intimidation, or attacks directed at a person or protected group.</li><li><strong>Abuse and exploitation:</strong> coercion, predatory behavior, exploitation, or conduct that endangers another person. Content or conduct that abuses, exploits, or endangers a child is prohibited.</li><li><strong>Privacy and consent violations:</strong> doxxing, credential theft, intimate material shared without consent, or exposing information that creates a safety risk.</li><li><strong>Fraud and deception:</strong> impersonation, scams, phishing, or falsely presenting an independent service as official Ratspeak infrastructure.</li><li><strong>Technical and network abuse:</strong> malware, spam, denial of service, resource exhaustion, or attempts to bypass safety and access controls.</li><li><strong>Illegal material:</strong> content or conduct that violates applicable law or infringes another person’s rights.</li></ul></section>
                <section><h2>Be a good network participant</h2><p>Reticulum can operate over scarce, shared, and community-managed links. Do not flood interfaces, exhaust storage, abuse discovery, forge official Ratspeak status, or deliberately degrade service for others. Follow operator policies and the radio and communications rules that apply where you are.</p></section>
                <section><h2>Public channels and independent hubs</h2><p>A channel hub can read the channel messages it forwards. Join only hubs you trust. A listing or discovery result is not an endorsement, and an independent hub may apply different rules or no meaningful moderation at all.</p><p>Official Ratspeak hubs, when available, will be clearly labeled and will follow these Guidelines. We may remove an independent hub from an official directory or warn users when credible reports show severe abuse, deception, or safety risk. That does not remove the underlying hub from the decentralized network.</p></section>
                <section><h2>Block, leave, and report</h2><ul><li><strong>Block:</strong> use the person view to stop displaying that participant’s channel activity locally. Network blackholing may also be available for known identities.</li><li><strong>Leave:</strong> disconnect from a channel or hub if it is unsafe, unwanted, or not what it claimed to be.</li><li><strong>Report:</strong> use the report action to prepare an email, review what will be shared, add context, and send it to mail@ratspeak.org.</li></ul><p>Preserve relevant identifiers, dates, hub and channel names, and a short description. Do not forward illegal imagery or expose more personal information than necessary. Reports are not sent automatically.</p></section>
                <section><h2>How Ratspeak responds</h2><p>For official services, Ratspeak may investigate, warn, restrict access, remove content or listings, preserve evidence where legally required, and refer credible imminent threats or illegal material to appropriate authorities. We prioritize imminent danger, exploitation, non-consensual intimate material, serious privacy violations, and severe or repeated targeted abuse.</p><p>For an independent hub, we may provide safety guidance, contact its operator when known, suppress it from an official directory, or act on other official Ratspeak services. We cannot promise removal from infrastructure we do not operate. We do not guarantee an individual outcome, but we will review good-faith reports as promptly as reasonably possible.</p></section>
                <section><h2>Immediate danger</h2><p>Ratspeak is not an emergency service and cannot locate a peer from a nickname alone. <strong>If someone is in immediate danger, contact the emergency service or a trusted local organization appropriate to your location.</strong></p></section>
                <section><h2>Contact</h2><p>To report a safety concern or ask a moderation question, email ${mail('Ratspeak safety report')}. Include “Urgent” in the subject only for a credible, time-sensitive safety concern.</p></section>
            `
        },
        support: {
            title: 'Support and Safety',
            intro: 'Technical support, beta feedback, privacy requests, and safety reports all go to the same small team by email. A clear subject helps us answer urgent reports first.',
            url: URLS.support,
            content: `
                <section><h2>Technical support</h2><p>For a reproducible problem, include:</p><ul><li>Your Ratspeak version, and whether it came from TestFlight, GitHub, or another package</li><li>Your device model and operating-system version</li><li>What you expected, what happened, and the exact sequence that triggers it</li><li>Whether the problem persists after reopening the app</li><li>Screenshots or relevant activity entries, with private keys, recovery words, and sensitive addresses removed</li></ul><p><strong>Never send an identity private key, recovery phrase, PIN, or unredacted secret.</strong> Public issue trackers are useful for non-sensitive software bugs. Email is better for security problems or private network details.</p></section>
                <section><h2>TestFlight feedback</h2><p>You can send crashes and screenshots through Apple’s TestFlight feedback, or email us directly. Beta software can change quickly, so include the build number shown in Ratspeak. If a build blocks access to your identity or messages, stop retrying destructive actions and contact us first.</p></section>
                <section><h2>Report a safety problem</h2><p>Use the in-app Report action when it is available. It prepares a message for you to review, and nothing is sent automatically. You can also email us with:</p><ul><li>The hub and channel name, and the hub address</li><li>The person’s visible name, identity hash, or LXMF address, if available</li><li>The approximate date and time</li><li>A concise description of the conduct and why it creates a safety issue</li><li>Whether the hub was clearly labeled as official Ratspeak infrastructure</li></ul><p>Do not attach illegal, exploitative, or non-consensual material, malware, or more private information than necessary. Describe the issue and preserve relevant identifiers instead.</p></section>
                <section><h2>Independent hubs and nodes</h2><p>Most Reticulum infrastructure is not owned or controlled by Ratspeak LLC. We can review app behavior, official listings, and official services. We may contact an independent operator if one is known, but only that operator can moderate or delete content from its hub.</p><p>If an independent hub is unsafe, leave it and block the relevant participant. A hub appearing in discovery is not proof that Ratspeak operates or endorses it.</p></section>
                <section><h2>Privacy and deletion requests</h2><p>Most Ratspeak information lives on your device and can be removed with local controls or by clearing app data. Preserve any identity backup you still need before clearing data; clearing it can also remove message history. For support correspondence or data intentionally sent to an official Ratspeak service, email us from the relevant address with “Privacy request” in the subject. We may need enough information to locate the correspondence and verify the request.</p><p>See the <button type="button" class="rs-legal-inline-link" data-legal-document="privacy">Privacy Policy</button> for what cannot be recalled from recipients or independent network infrastructure.</p></section>
                <section><h2>Emergencies</h2><p>Ratspeak is not an emergency service. It cannot dispatch help, reliably identify a person from a network nickname, or guarantee delivery. <strong>If someone is in immediate danger, contact emergency services or a trusted local safety organization appropriate to your location.</strong></p><p>For a credible, time-sensitive issue involving an official Ratspeak service, use the subject “Urgent safety report” and explain why it is urgent. Do not use that label for ordinary support requests.</p></section>
                <section><h2>Contact</h2><p>Write to ${mail('Ratspeak support')}, the official contact for support, privacy, legal, and safety matters. Include your platform, Ratspeak version, and the feature involved when relevant. Ratspeak does not currently provide phone support.</p></section>
            `
        },
        licenses: {
            title: 'Licenses',
            version: '2026-11-27',
            intro: 'Ratspeak is published under the Reticulum License and is built on Rust ports of Mark Qvist’s Reticulum, LXMF, and LXST. Each component’s license is below.',
            url: URLS.licenses,
            content: `
                <section><h2>Ratspeak</h2><p>Ratspeak is licensed under the Reticulum License, Copyright (c) 2026 Ratspeak LLC. The source is published at github.com/ratspeak/Ratspeak.</p></section>
                <section><h2>Reticulum and LXMF components</h2><p>Ratspeak bundles rsReticulum and rsLXMF, Rust ports of Mark Qvist’s reference implementations of Reticulum and LXMF, under the Reticulum License.</p><ul><li>rsReticulum: derived from github.com/markqvist/Reticulum. Copyright (c) 2016-2026 Mark Qvist, unless otherwise noted; additions and modifications Copyright (c) 2026 Ratspeak LLC.</li><li>rsLXMF: derived from github.com/markqvist/LXMF. Copyright (c) 2020-2026 Mark Qvist, unless otherwise noted; additions and modifications Copyright (c) 2026 Ratspeak LLC.</li></ul></section>
                <section><h2>Voice (LXST)</h2><p>Voice calls use rsLXST, a port of the LXST reference implementation, under a separate license from its author, reproduced exactly:</p><p>LXST Copyright 2026 Mark Qvist.<br><br>This implementation of LXST is derived from the LXST reference implementation,<br>and used under license for Ratspeak, for non-commercial use only.<br>No derivatives or use outside Ratspeak is permitted.<br><br>For commercial licensing inquiries, contact license@unsigned.io</p><p>Because of those terms, any build of Ratspeak that includes rsLXST is non-commercial, and no derivative of rsLXST or use of it outside Ratspeak is permitted. The Reticulum License’s permission to sell covers the rest of the software; no builds or software outside of Ratspeak-owned projects are allowed to utilize rsLXST in any form.</p></section>
                <section><h2>Reticulum License</h2><p>Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:</p><ul><li>The Software shall not be used in any kind of system which includes amongst its functions the ability to purposefully do harm to human beings.</li><li>The Software shall not be used, directly or indirectly, in the creation of an artificial intelligence, machine learning or language model training dataset, including but not limited to any use that contributes to the training or development of such a model or algorithm.</li><li>The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.</li></ul><p>THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.</p></section>
                <section><h2>Other components</h2><p>Other bundled third-party components keep their own licenses. Their notices ship with the app’s resources and are listed in the source repository.</p><ul><li>jsQR 1.4.0, which reads contact-card QR codes: Apache License 2.0. Source: github.com/cozmo/jsQR.</li><li>Outfit, the interface typeface: SIL Open Font License 1.1. Copyright 2021 The Outfit Project Authors (github.com/Outfitio/Outfit-Fonts).</li><li>JetBrains Mono, the typeface for addresses and codes: SIL Open Font License 1.1. Copyright 2020 The JetBrains Mono Project Authors (github.com/JetBrains/JetBrainsMono).</li><li>Opus, the voice codec for calls and voice messages, through opus-rs 0.1.42: BSD 3-Clause License, with the Opus patent notice. Copyright 2026 restsend.com; Copyright 2001-2023 Xiph.Org, Skype Limited, Octasic, and others. Source: github.com/restsend/opus-rs.</li><li>Codec2, the low-bandwidth voice codec, in lxst-codec2: a modified version of codec2 0.3.1 by David Rowe and Matt Weeks (github.com/scriptjunkie/codec2), with parts of David Rowe’s Codec2 (github.com/drowe67/codec2). GNU Lesser General Public License 2.1 only, and MIT as its upstream declares. The modified source is published at github.com/ratspeak/rsLXST.</li><li>KISS FFT, inside Codec2: BSD 3-Clause License. Copyright (c) 2003-2010 Mark Borgerding.</li><li>SQLCipher 4.20.0, which encrypts the database: BSD 3-Clause License. Copyright (c) 2025, ZETETIC LLC. Source: github.com/sqlcipher/sqlcipher.</li><li>ring 0.17.14, the ciphers that encrypt the database and secure web connections: ISC License, and Apache License 2.0 for its BoringSSL code. Copyright 2015-2025 Brian Smith. Source: github.com/briansmith/ring.</li><li>btleplug 0.13.4, which Ratspeak Core uses for Bluetooth: BSD 3-Clause License. Copyright (c) 2020-2021 Nonpolynomial. Source: github.com/deviceplug/btleplug.</li></ul></section>
            `
        }
    });

    function showError(message) {
        if (typeof showToast === 'function') {
            showToast(message, 'toast-error', 5000);
        }
    }

    function content(legalDocument) {
        return typeof legalDocument.content === 'function' ? legalDocument.content() : legalDocument.content;
    }

    // The effective date and nothing else on the first line (none for an unversioned document), what
    // changed when it opened as an update, the introduction, then its sections.
    function documentHtml(id, legalDocument, changed) {
        var html = '';
        if (legalDocument.version) {
            var date = RS.kit && typeof RS.kit.longDate === 'function' ? RS.kit.longDate(legalDocument.version) : legalDocument.version;
            html += '<p class="rs-legal-effective">Effective <time datetime="' + legalDocument.version + '">' + date + '</time></p>';
        }
        if (legalDocument.changes && changed.indexOf(id) !== -1) {
            html += '<p class="rs-legal-changes"><strong>What changed:</strong> ' + legalDocument.changes.summary + '</p>';
        }
        return html + '<p class="rs-legal-intro">' + legalDocument.intro + '</p>' + content(legalDocument);
    }

    // options: { changed: ids that open with their "What changed" note, onClose() }. Returns the sheet, or false.
    function openDocument(documentId, options) {
        options = options || {};
        var initial = DOCUMENTS[documentId];
        if (!initial || typeof _rsBuildSheet !== 'function') return false;

        var currentId = documentId;
        var changed = Array.isArray(options.changed) ? options.changed : [];
        // The Medium dialog keeps lines at a reading measure.
        var built = _rsBuildSheet({
            title: initial.title,
            size: 'md',
            sheetClass: 'rs-legal-sheet',
            nativeBackValue: true
        }, function() {
            if (typeof options.onClose === 'function') options.onClose();
        });

        var article = document.createElement('article');
        article.className = 'rs-legal-document';
        built.body.appendChild(article);

        var online = document.createElement('button');
        online.type = 'button';
        online.className = 'ui-btn rs-legal-online';
        online.textContent = 'View current version online';
        online.addEventListener('click', function() {
            var current = DOCUMENTS[currentId];
            Promise.resolve(RS.openExternalUrl(current.url)).then(function(opened) {
                if (opened === false) throw new Error('The online copy could not be opened.');
            }).catch(function(error) {
                showError((error && error.message) || 'The online copy could not be opened.');
            });
        });

        var done = document.createElement('button');
        done.type = 'button';
        done.className = 'ui-btn ui-btn--primary';
        done.textContent = 'Done';
        done.addEventListener('click', function() { built.dismiss(true); });
        built.footer.appendChild(online);
        built.footer.appendChild(done);

        function render(nextId) {
            var legalDocument = DOCUMENTS[nextId];
            if (!legalDocument) return;
            currentId = nextId;
            // The dialog title names the document.
            if (built.title) built.title.textContent = legalDocument.title;
            article.setAttribute('data-legal-document-id', nextId);
            article.innerHTML = documentHtml(nextId, legalDocument, changed);
            built.body.scrollTop = 0;
            // Only a document ratspeak.org publishes offers its online copy.
            online.hidden = !legalDocument.url;
            if (legalDocument.url) online.setAttribute('aria-label', 'View the current online ' + legalDocument.title);
        }

        article.addEventListener('click', function(event) {
            var documentLink = event.target.closest('[data-legal-document]');
            if (documentLink) {
                event.preventDefault();
                render(documentLink.getAttribute('data-legal-document'));
                return;
            }
            var emailLink = event.target.closest('[data-legal-email]');
            if (!emailLink) return;
            event.preventDefault();
            var subject = emailLink.getAttribute('data-legal-email') || 'Ratspeak support';
            Promise.resolve(RS.openSupportEmail(subject, '')).then(function(opened) {
                if (opened === false) throw new Error('No email app is available.');
            }).catch(function(error) {
                showError((error && error.message) || 'No email app is available.');
            });
        });

        // The kit dialog closes on its scrim, Escape, a swipe down on a phone, and native Back.
        render(documentId);
        built.present();
        return built;
    }

    // This app's first-run agreement: the documents to view, in order, with each one's version.
    var AGREEMENT = ['terms', 'privacy', 'guidelines'];

    function agreementDocuments() {
        return AGREEMENT.map(function(id) {
            var legalDocument = DOCUMENTS[id];
            return {
                id: id,
                name: legalDocument.title,
                summary: legalDocument.summary,
                version: legalDocument.version,
                change: legalDocument.changes ? legalDocument.changes.lead : '',
                phrase: legalDocument.phrase || ''
            };
        });
    }

    window.RS.legal = Object.freeze({
        version: '2026-11-22',
        urls: URLS,
        documents: DOCUMENTS,
        open: openDocument,
        agreement: agreementDocuments
    });
})();
