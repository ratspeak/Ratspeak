#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#pragma clang assume_nonnull begin

// RatspeakAudioDevice's reports to the host (src/ios_audio.rs).

/// PCM recorded on `stream`: s16le, mono, 48 kHz, any number of samples.
void ratspeak_audio_captured(int32_t stream, const uint8_t *pcm, size_t length);
/// `frames` 20 ms frames of `stream` have played in all since its open.
void ratspeak_audio_played(int32_t stream, int64_t frames);
/// iOS took the audio from `stream`, or its microphone failed.
void ratspeak_audio_interrupted(int32_t stream);
/// A call's counts in 20 ms frames since its open (`stream_in`, `stream_out`): played out by the
/// hardware, times playback ran dry, dropped, restarts; every few seconds and once `closed`; then
/// those handed to the player, the output in use (`speaker`, `receiver`, …) and its volume (0–100).
void ratspeak_audio_stats(int32_t stream_in, int32_t stream_out, int64_t played,
                          int64_t underruns, int64_t dropped, int64_t restarts, bool closed,
                          int64_t scheduled, const char *output, int32_t volume);
/// Whether the call records from the microphone; told when it changes.
void ratspeak_audio_call_microphone(bool available);

// RatspeakCallKit's actions on the system call screen (src/ios_calls.rs):
// 0 answer, 1 end, 2 mute (`muted`), for the call the host named `call`.
void ratspeak_call_action(int32_t code, const char *call, bool muted);
// Who rings `call`: 0 CallKit; the page where CallKit cannot: 1 not here (China mainland),
// 2 Focus or Do Not Disturb filtered it, 3 refused otherwise.
void ratspeak_call_ring(const char *call, int32_t verdict);
// Whether the phone is on a call that is not Ratspeak's; told when it changes.
void ratspeak_other_call(bool active);
// Ratspeak is leaving the front (`willResignActive`): a call still ringing is no longer shown.
void ratspeak_call_resigned(void);

// RatspeakRingtone: the call's route, outputs or volume moved; `outputs` is what `outputs` returns.
void ratspeak_audio_route_changed(const char *outputs);

#pragma clang assume_nonnull end

#ifdef __cplusplus
}
#endif
