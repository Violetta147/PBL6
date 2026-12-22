import unittest
from argparse import Namespace
from unittest.mock import Mock, patch, call
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("pi_bench", Path(__file__).with_name("pi_bench.py"))
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)


class TestBench(unittest.TestCase):
    def setUp(self):
        self.lg = Mock(TX_PWM=0)
        self.lg.gpiochip_open.return_value = 3
        self.lg.gpio_get_chip_info.return_value = (0, 58, "gpiochip0", "pinctrl-bcm2711")
        self.lg.gpio_get_line_info.side_effect = lambda h, p: (0, p, 0, "", "")
        self.lg.tx_busy.return_value = False
        self.mux = self.enterContext(patch.object(b.subprocess, "check_output",
            side_effect=lambda cmd, **kw: cmd[-1]+": ip pd | lo"))
        self.enterContext(patch.object(b.time, "sleep"))
        self.enterContext(patch.object(b.sys.stdin, "isatty", return_value=True))
        self.enterContext(patch("builtins.print"))

    def run_mode(self, mode, answers=("OFF","TEST")):
        args = Namespace(mode=mode, pan_us=1500, tilt_us=1490, delta_us=10)
        with patch("builtins.input", side_effect=answers):
            b.run(self.lg, args)

    def test_check_read_only(self):
        self.run_mode("check")
        self.assertEqual(self.mux.call_count, 5)
        self.lg.gpio_claim_output.assert_not_called()
        self.lg.gpiochip_close.assert_called_once_with(3)

    def test_pin_conflict(self):
        for flags, user, mux in [(1,"","ip"),(0,"fan","ip"),(0,"","a0"),(0,"","op")]:
            self.lg.gpio_get_line_info.side_effect = lambda h,p: (0,p,flags,"",user)
            self.mux.side_effect = lambda cmd, **kw: cmd[-1]+": "+mux
            with self.assertRaises(RuntimeError):
                self.run_mode("pair")
        self.lg.gpio_claim_output.assert_not_called()

    def test_led_only(self):
        self.run_mode("led", ["LED"])
        self.lg.tx_servo.assert_not_called()
        writes = [c.args[1:] for c in self.lg.gpio_write.call_args_list]
        self.assertEqual(writes[:18], [(p, mask>>i & 1) for mask in (1,2,4,3,5,0)
                                      for i,p in enumerate((17,27,22))])
        self.assertEqual(writes[-3:], [(22,0),(27,0),(17,0)])
        for p in (17, 27, 22):
            self.lg.assert_has_calls([call.gpio_write(3, p, 0),
                                      call.gpio_claim_input(3, p), call.gpio_free(3, p)])

    def test_individual_and_pair(self):
        for mode, pins, steps in [("pan",[12],5),("tilt",[13],5),("pair",[12,13],9)]:
            self.lg.reset_mock()
            self.run_mode(mode)
            self.assertEqual(self.lg.gpio_claim_output.call_args_list,[call(3,p,0) for p in pins])
            active = [c.args for c in self.lg.tx_servo.call_args_list]
            self.assertEqual(len(active), steps*len(pins))
            self.assertTrue(all(c[3:]==(50,0,35) for c in active))
            self.assertEqual([c[2] for c in active if c[1]==12],
                             ([1500,1510,1500,1490,1500]+[1500]*(steps-5)) if 12 in pins else [])
            self.assertEqual([c[2] for c in active if c[1]==13],
                             ([1490]*(steps-5)+[1490,1500,1490,1480,1490]) if 13 in pins else [])
            self.assertEqual(self.lg.gpio_free.call_count,len(pins))
            for p in pins:
                self.lg.assert_has_calls([call.gpio_claim_input(3, p), call.gpio_free(3, p)])

    def test_cancel(self):
        for answers in [("no",), ("OFF","no")]:
            with self.assertRaises(RuntimeError):
                self.run_mode("pair", answers)
        self.assertFalse(any(c.args[2] for c in self.lg.tx_servo.call_args_list))

    def test_interrupted(self):
        self.lg.tx_busy.side_effect = lambda *a: b.interrupted(1, None)
        with self.assertRaises(KeyboardInterrupt):
            self.run_mode("pair")
        for p in (12,13):
            self.lg.assert_has_calls([call.gpio_claim_input(3, p), call.gpio_free(3, p)])
        self.assertTrue(all(c.args[2] for c in self.lg.tx_servo.call_args_list))

    def test_partial_claim(self):
        self.lg.gpio_claim_output.side_effect = [0,RuntimeError("busy")]
        with self.assertRaises(RuntimeError):
            self.run_mode("pair")
        self.lg.gpio_free.assert_called_once_with(3,12)
        self.lg.gpio_claim_input.assert_called_once_with(3, 12)
        self.lg.tx_servo.assert_not_called()

    def test_limits(self):
        for pan, delta in [(None,10),(1000,5),(1990,20),(1500,4),(1500,21)]:
            with self.assertRaises(ValueError):
                b.plan("pair",pan,1500,delta)
