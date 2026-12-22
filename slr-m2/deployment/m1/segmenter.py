"""Timestamp-driven causal arms-down segmentation."""
from dataclasses import dataclass, asdict
import math

ONSET_RECOVERY_SECONDS = .15

@dataclass(frozen=True)
class Config:
    onset: float = .35
    leading: float = .3
    rest: float = .35
    trailing: float = .2
    utterance_rest: float = 1.5
    max_duration: float = 15.
    gap: float = .5
    visibility: float = .5
    wrist_below_hip: float = -.15
    elbow_below_shoulder: float = .3

    def __post_init__(self):
        if any(not math.isfinite(v) for v in asdict(self).values()):
            raise ValueError('Configuration must be finite')
        if min(self.onset, self.rest, self.max_duration, self.gap) <= 0:
            raise ValueError('Durations must be positive')
        if min(self.leading, self.trailing) < 0 or self.utterance_rest <= self.rest:
            raise ValueError('Invalid context or utterance duration')


def arm_states(pose, visibility, config):
    states = []
    for shoulder, elbow, wrist, hip in ((0,2,4,6), (1,3,5,7)):
        indices = (shoulder, elbow, wrist, hip)
        if any(visibility[i] < config.visibility or not math.isfinite(float(visibility[i]))
               or not all(math.isfinite(float(v)) for v in pose[i][:2]) for i in indices):
            states.append(None)
            continue
        torso = pose[hip][1] - pose[shoulder][1]
        if torso <= .02:
            states.append(None)
            continue
        down = (pose[wrist][1] >= pose[hip][1] + config.wrist_below_hip * torso
                and pose[elbow][1] >= pose[shoulder][1] + config.elbow_below_shoulder * torso)
        states.append('rest' if down else 'active')
    return states


class Segmenter:
    def __init__(self, config=None):
        self.config = config or Config()
        self.state = 'UNKNOWN'
        self.last = None
        self.rest_since = self.start = self.unknown_since = None
        self._rest_unobserved = 0.
        self._reset_onset()
        self._onset_tracking_loss = None
        self.segment_id = 0
        self.utterance_id = 0
        self.has_segments = False

    def close(self, timestamp, status, reason=None):
        self.segment_id += 1
        result = dict(segment_id=str(self.segment_id), utterance_id=str(self.utterance_id),
                      start=max(0., self.start-self.config.leading), movement_start=self.start,
                      movement_end=self.rest_since if status == 'complete' else timestamp,
                      end=min(timestamp, self.rest_since+self.config.trailing) if status == 'complete' else timestamp,
                      finalized_at=timestamp, status=status, reason=reason)
        self.start = None
        self._reset_onset()
        self.has_segments |= status == 'complete'
        return result

    def _reset_onset(self):
        self.onset_since = None
        self._onset_arms = ()
        self._onset_dropout = None
        self._onset_unobserved = 0.

    def _hold_onset(self, previous, timestamp, arms):
        if (self.state != 'READY' or self.start is not None or self.onset_since is None
                or previous is None or self._onset_unobserved > 0.
                or arms.count(None) != 1 or 'active' not in arms):
            return False
        active_side = arms.index('active')
        if self._onset_arms[active_side] != 'active':
            return False
        # Bound the whole interval between complete observations, not the missing-frame count.
        last_observed, side = self._onset_dropout or (previous, active_side)
        if side != active_side or timestamp-last_observed > ONSET_RECOVERY_SECONDS + 1e-9:
            return False
        self._onset_dropout = (last_observed, side)
        return True

    def _onset_drop_event(self, timestamp, arms):
        missing = arms.count(None)
        loss = self._onset_tracking_loss
        if loss is None:
            if not missing or self.state != 'READY' or self.onset_since is None:
                return None
            loss = (self.last, self.onset_since)
        last_observed, onset_started_at = loss
        # Some losses already canceled onset, but report them only once they qualify.
        dropped = missing == 2 or timestamp-last_observed > ONSET_RECOVERY_SECONDS + 1e-9
        self._onset_tracking_loss = loss if missing and not dropped else None
        if dropped:
            return dict(type='onset_dropped', utterance_id=str(self.utterance_id),
                        timestamp=timestamp, onset_started_at=onset_started_at)
        return None

    def _validate_time(self, timestamp):
        if not math.isfinite(timestamp) or timestamp < 0 or (self.last is not None and timestamp <= self.last):
            raise ValueError('Timestamps must be finite and strictly increasing')

    def feed(self, timestamp, arms):
        self._validate_time(timestamp)
        events = []
        onset_drop = self._onset_drop_event(timestamp, arms)
        if onset_drop is not None:
            events.append(onset_drop)
        previous = self.last
        gap = previous is not None and timestamp-previous > self.config.gap
        self.last = timestamp
        if gap:
            if self.start is not None:
                events.append(self.close(timestamp, 'incomplete', 'timestamp_gap'))
            self.state = 'UNKNOWN'
            self.rest_since = None
            self._reset_onset()
        if None in arms:
            if self._hold_onset(previous, timestamp, arms):
                return events
            if self.unknown_since is None:
                self.unknown_since = timestamp
            self.rest_since = None
            self._reset_onset()
            if self.start is not None and timestamp-self.unknown_since >= self.config.gap:
                events.append(self.close(timestamp, 'incomplete', 'tracking_loss'))
            self.state = 'UNKNOWN'
            return events
        self.unknown_since = None
        if self._onset_dropout is not None:
            last_observed, active_side = self._onset_dropout
            self._onset_dropout = None
            unobserved = timestamp-last_observed
            if unobserved > ONSET_RECOVERY_SECONDS + 1e-9 or arms[active_side] != 'active':
                self.state = 'UNKNOWN'
                self._reset_onset()
            else:
                self._onset_unobserved = unobserved
        resting = all(arm == 'rest' for arm in arms)
        if self.start is not None and timestamp-self.start >= self.config.max_duration:
            events.append(self.close(timestamp, 'incomplete', 'duration_limit'))
            self.state = 'UNKNOWN'
            self.rest_since = None
        if resting:
            if self.rest_since is None:
                self.rest_since = timestamp
                self._rest_unobserved = 0.
            elapsed = timestamp-self.rest_since-self._rest_unobserved
            if self.start is not None:
                self.state = 'END_PENDING'
                if elapsed + 1e-9 >= max(self.config.rest, self.config.trailing):
                    events.append(self.close(timestamp, 'complete'))
                    self.state = 'READY'
            elif elapsed + 1e-9 >= self.config.rest:
                self.state = 'READY'
            self._reset_onset()
            if self.has_segments and elapsed >= self.config.utterance_rest:
                events.append(dict(type='utterance_end', utterance_id=str(self.utterance_id), timestamp=timestamp))
                self.utterance_id += 1
                self.has_segments = False
        else:
            self.rest_since = None
            if self.start is not None:
                self.state = 'CAPTURING'
            elif self.state == 'READY':
                if self.onset_since is None:
                    self.onset_since = timestamp
                self._onset_arms = tuple(arms)
                observed = timestamp-self.onset_since-self._onset_unobserved
                if observed + 1e-9 >= self.config.onset:
                    self.start = self.onset_since
                    self.state = 'CAPTURING'
        return events

    def finish(self):
        return [self.close(self.last, 'incomplete', 'end_of_file')] if self.start is not None else []


class TrackingSegmenter(Segmenter):
    """Pause the C1 live clocks during pose loss, retaining the original clip boundaries."""

    def feed(self, timestamp, arms):
        self._validate_time(timestamp)
        missing = None in arms
        if self.last is None or timestamp - self.last > self.config.gap:
            self.unknown_since = None
            return super().feed(timestamp, arms)
        if not missing and self.unknown_since is None:
            return super().feed(timestamp, arms)

        events = []
        if self.unknown_since is None:
            self.unknown_since = self.last
        lost = timestamp - self.unknown_since
        # A visible active arm contradicts pending rest even if the other arm is lost.
        if 'active' in arms:
            self.rest_since = None
            if self.start is not None:
                self.state = 'CAPTURING'
        if lost + 1e-9 >= self.config.gap:
            if self.start is not None:
                events.append(self.close(timestamp, 'incomplete', 'tracking_loss'))
        if lost > ONSET_RECOVERY_SECONDS + 1e-9:
            if self.start is None and self.onset_since is not None:
                events.append(dict(type='onset_dropped', utterance_id=str(self.utterance_id),
                                   timestamp=timestamp, onset_started_at=self.onset_since))
            self._reset_onset()
            self.rest_since = None
            self.state = 'UNKNOWN' if self.start is None else 'CAPTURING'
        elif not missing:
            if self.rest_since is not None:
                self._rest_unobserved += lost
            if self.start is None and self.onset_since is not None:
                same_arm = any(old == new == 'active' for old, new in zip(self._onset_arms, arms))
                if same_arm and self._onset_unobserved + lost <= ONSET_RECOVERY_SECONDS + 1e-9:
                    self._onset_unobserved += lost
                else:
                    self._reset_onset()
        if missing:
            self.last = timestamp
            return events
        self.unknown_since = None
        return events + super().feed(timestamp, arms)
