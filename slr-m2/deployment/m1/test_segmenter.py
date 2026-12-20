import unittest
from .segmenter import Segmenter

class SegmentationTests(unittest.TestCase):
    def test_hold_repeat_and_end(self):
        s=Segmenter(); events=[]
        for i in range(100):
            active=10<=i<30 or 45<=i<65
            events.extend(s.feed(i/10,['active' if active else 'rest','rest']))
        complete=[e for e in events if e.get('status')=='complete']
        self.assertEqual(len(complete),2)
        self.assertNotEqual(complete[0]['segment_id'],complete[1]['segment_id'])
        self.assertAlmostEqual(complete[0]['movement_start'],1.)
        self.assertAlmostEqual(complete[0]['end'],3.2)
    def test_missing_is_not_rest(self):
        s=Segmenter(); events=[]
        for i in range(30):
            arms=['rest','rest'] if i<10 else ['active','rest'] if i<20 else [None,None]
            events.extend(s.feed(i/10,arms))
        self.assertEqual([e['status'] for e in events],['incomplete'])
    def test_eof(self):
        s=Segmenter()
        for i in range(20):
            s.feed(i/10,['rest','rest'] if i<10 else ['active','active'])
        self.assertEqual(s.finish()[0]['reason'],'end_of_file')
    def test_timestamp_validation(self):
        s=Segmenter();s.feed(0,['rest','rest'])
        with self.assertRaises(ValueError):s.feed(0,['rest','rest'])

class OnsetRecoveryTests(unittest.TestCase):
    def trace(self, name, overrides=None, *, second_end=60, skipped=()):
        """Three one-second signs at 20 FPS, unless the second is cut short."""
        overrides = overrides or {}
        segmenter = Segmenter()
        captures = []
        events = []
        for frame in range(100):
            if frame in skipped:
                continue
            timestamp = frame / 20
            active = 10 <= frame < 30 or 40 <= frame < second_end or 70 <= frame < 90
            arms = overrides.get(frame, ('active', 'rest') if active else ('rest', 'rest'))
            was_open = segmenter.start is not None
            events.extend(segmenter.feed(timestamp, arms))
            if not was_open and segmenter.start is not None:
                captures.append(timestamp)
        events.extend(segmenter.finish())
        complete = [event for event in events if event.get('status') == 'complete']
        incomplete = [event for event in events if event.get('status') == 'incomplete']
        starts = [event['movement_start'] for event in events if 'movement_start' in event]
        result = (len(complete), len(incomplete), starts, captures)
        print(f'{name}: complete={result[0]} incomplete={result[1]} '
              f'movement_start={starts} capturing={captures}')
        return result

    def test_normal_tracking(self):
        self.assertEqual(self.trace('normal'), (3, 0, [.5, 2., 3.5], [.85, 2.35, 3.85]))

    def test_missing_resting_arm_for_one_frame_recovers_original_onset(self):
        result = self.trace('one_frame', {43: ('active', None)})
        self.assertEqual(result, (3, 0, [.5, 2., 3.5], [.85, 2.45, 3.85]))

    def test_missing_time_does_not_count_toward_onset(self):
        # The second movement lasts 400 ms, but only 300 ms are observed.
        result = self.trace('no_missing_time_credit', {43: ('active', None)}, second_end=48)
        self.assertEqual(result, (2, 0, [.5, 3.5], [.85, 3.85]))

    def test_drop_longer_than_grace_cancels_onset(self):
        result = self.trace('prolonged_loss', {i: ('active', None) for i in range(43, 46)})
        self.assertEqual(result, (2, 0, [.5, 3.5], [.85, 3.85]))

    def test_recovers_at_grace_boundary(self):
        result = self.trace('at_150_ms', {43: ('active', None), 44: ('active', None)})
        self.assertEqual(result, (3, 0, [.5, 2., 3.5], [.85, 2.5, 3.85]))

    def test_both_arms_missing_cancels_onset(self):
        result = self.trace('both_missing', {43: ('active', None), 44: (None, None)})
        self.assertEqual(result, (2, 0, [.5, 3.5], [.85, 3.85]))

    def test_recovery_to_rest_cancels_onset(self):
        result = self.trace('back_to_rest', {43: ('active', None)}, second_end=44)
        self.assertEqual(result, (2, 0, [.5, 3.5], [.85, 3.85]))

    def test_second_dropout_during_same_onset_cancels_onset(self):
        result = self.trace('second_loss', {43: ('active', None), 46: ('active', None)})
        self.assertEqual(result, (2, 0, [.5, 3.5], [.85, 3.85]))

    def test_other_arm_active_on_recovery_cancels_onset(self):
        overrides = {43: ('active', None)}
        overrides.update({i: ('rest', 'active') for i in range(44, 60)})
        result = self.trace('arm_switched', overrides)
        self.assertEqual(result, (2, 0, [.5, 3.5], [.85, 3.85]))

    def test_timestamp_gap_still_cancels_onset(self):
        result = self.trace('timestamp_gap', {43: ('active', None)}, skipped=range(44, 54))
        self.assertEqual(result, (2, 0, [.5, 3.5], [.85, 3.85]))


if __name__=='__main__':unittest.main()
