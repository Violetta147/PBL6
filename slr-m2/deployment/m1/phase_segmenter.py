"""Decode delayed Vision phases using the existing C1 tracking and context policy."""
import math

from deployment.m1.segmenter import TrackingSegmenter


class PhaseArms(list):
    """The current arm states drive the UI and utterance clock, delayed ticks drive M1."""

    def __init__(self, arms, ticks):
        super().__init__(arms)
        self.ticks = ticks


class PhaseSegmenter(TrackingSegmenter):
    """Keep the complete movement around SIGN for the full-recording recognizer."""

    def __init__(self, config=None):
        super().__init__(config)
        self.saw_sign = False
        self.camera_time = None

    def close(self, timestamp, status, reason=None):
        if status == "complete" and not self.saw_sign:
            status, reason = "incomplete", "no_sign_phase"
        event = super().close(timestamp, status, reason)
        event["finalized_at"] = self.camera_time
        event["segmenter"] = "front_dtw_v1"
        self.saw_sign = False
        return event

    def feed(self, timestamp, arms):
        if (not math.isfinite(timestamp) or timestamp < 0 or
                (self.camera_time is not None and timestamp <= self.camera_time)):
            raise ValueError("Invalid camera timestamp")
        self.camera_time = timestamp
        events = []
        if isinstance(arms, PhaseArms):
            ticks = arms.ticks
        else:
            # Transport failure. Pause the delayed clock instead of falling back to arm labels.
            ticks = [(timestamp - 5 / 25, -2)] if timestamp >= 5 / 25 else []
        for t, phase in ticks:
            if self.last is not None and t <= self.last + 1e-9:
                continue
            if not math.isfinite(t) or t > timestamp + 1e-9 or phase not in (-2, -1, 0, 1, 2, 3):
                raise ValueError("Invalid front_dtw_v1 phase tick")
            # Count the last full resting interval before the first moving frame.
            if (self.state == "UNKNOWN" and self.rest_since is not None and
                    self.unknown_since is None and self.last is not None and
                    t - self.last <= self.config.gap and
                    t - self.rest_since - self._rest_unobserved >= self.config.rest):
                self.state = "READY"
            # No REST is synthesized on a missed pose. PREPARE and RETRACT both
            # belong inside the clip, and neither alone can trigger recognition.
            # Keep earned readiness through short uncertainty. The tracking
            # policy still cancels pending onset and rest evidence as usual.
            since = self.unknown_since if self.unknown_since is not None else self.last
            keep_ready = (self.state == "READY" and since is not None
                          and t - since + 1e-9 < self.config.gap)
            state = None if phase < 0 else "rest" if phase == 0 else "active"
            events.extend(super().feed(t, [state, state]))
            if keep_ready and self.state == "UNKNOWN" and self.start is None:
                self.state = "READY"
                if phase in (1, 2):
                    self.onset_since = t
                    self._onset_arms = (state, state)
            if self.start is None and self.onset_since is None:
                self.saw_sign = False
            elif phase == 2:
                self.saw_sign = True
        return events
