# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Ratspeak's boundaries. Its Rust resolves these classes and members by
# their literal JVM names, and JNI binds their natives by name.
# RatspeakHostClient is kept by :network-client's consumer rules.
-keep class org.ratspeak.android.MainActivity { *; }
-keep class org.ratspeak.android.RatspeakTextShares { *; }
-keep class org.ratspeak.android.RatspeakMessengerBridge { *; }
-keep class org.ratspeak.android.RatspeakNotifications { *; }
-keep class org.ratspeak.android.RatspeakUiBridge { *; }
-keep class org.ratspeak.android.RatspeakAudioDevice { *; }
-keep class org.ratspeak.android.RatspeakRingtone { *; }
# Called from libratspeak_alerts.so in :alerts.
-keep class org.ratspeak.android.RatspeakAlertService { *; }
-keep class org.ratspeak.android.RatspeakAlertService$Companion { *; }
# Its natives are libratspeak.so's (the call notification's Hang up, Core-Telecom).
-keep class org.ratspeak.android.RatspeakCallService { *; }
-keep class org.ratspeak.android.RatspeakCallService$Companion { *; }
# Ratspeak's own host without Ratspeak Core (android_client.rs).
-keep class org.ratspeak.android.RatspeakStandalone { *; }

# The page's window.RatspeakAndroid (JavaScript interface)
-keepclassmembers class org.ratspeak.android.MainActivity$MessengerBridge {
    @android.webkit.JavascriptInterface <methods>;
}
