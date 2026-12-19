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

    def ready(self):
        segmenter = Segmenter()
        segmenter.feed(0., ['rest', 'rest'])
        segmenter.feed(.35, ['rest', 'rest'])
        self.assertEqual(segmenter.state, 'READY')
        return segmenter

    def test_one_sided_dropout_before_first_confirmed_active_frame(self):
        for partial, complete in [(['active', None], ['active', 'rest']),
                                  ([None, 'active'], ['rest', 'active'])]:
            with self.subTest(partial=partial):
                s = self.ready()
                s.feed(.40, partial)
                self.assertEqual(s.state, 'READY')
                self.assertIsNone(s.onset_since)
                s.feed(.45, complete)
                s.feed(.79, complete)
                self.assertEqual(s.state, 'READY')
                s.feed(.80, complete)
                self.assertEqual(s.state, 'CAPTURING')
                self.assertEqual(s.start, .45)

    def test_one_sided_dropout_pauses_onset_without_crediting_missing_time(self):
        s = self.ready()
        active = ['active', 'rest']
        s.feed(.40, active)
        s.feed(.50, active)
        s.feed(.55, ['active', None])
        s.feed(.60, active)
        s.feed(.75, active)
        self.assertEqual(s.state, 'READY')
        s.feed(.85, active)
        self.assertEqual(s.state, 'CAPTURING')
        self.assertEqual(s.start, .40)

    def test_unrecovered_onset_returns_to_unknown(self):
        scenarios = [
            [(.50, ['active', None]), (.55, ['active', None])],
            [(.50, ['active', None]), (.66, ['active', 'rest'])],
            [(.50, [None, None])],
            [(.50, ['rest', None])],
            [(.50, ['active', None]), (.55, ['active', 'rest']), (.60, ['active', None])],
        ]
        for frames in scenarios:
            with self.subTest(frames=frames):
                s = self.ready()
                s.feed(.45, ['active', 'rest'])
                for timestamp, arms in frames:
                    self.assertEqual(s.feed(timestamp, arms), [])
                self.assertEqual(s.state, 'UNKNOWN')
                self.assertIsNone(s.onset_since)
                s.feed(.80, ['active', 'rest'])
                self.assertEqual(s.state, 'UNKNOWN')

    def test_recovery_to_rest_cancels_pending_onset(self):
        s = self.ready()
        s.feed(.40, ['active', 'rest'])
        s.feed(.45, ['active', None])
        s.feed(.50, ['rest', 'rest'])
        self.assertIsNone(s.onset_since)
        s.feed(.55, ['active', 'rest'])
        s.feed(.85, ['active', 'rest'])
        self.assertEqual(s.state, 'READY')
        s.feed(.90, ['active', 'rest'])
        self.assertEqual(s.state, 'CAPTURING')
        self.assertEqual(s.start, .55)
    def test_eof(self):
        s=Segmenter()
        for i in range(20):
            s.feed(i/10,['rest','rest'] if i<10 else ['active','active'])
        self.assertEqual(s.finish()[0]['reason'],'end_of_file')
    def test_timestamp_validation(self):
        s=Segmenter();s.feed(0,['rest','rest'])
        with self.assertRaises(ValueError):s.feed(0,['rest','rest'])

if __name__=='__main__':unittest.main()
