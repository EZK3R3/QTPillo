"""Regression tests for the gate interpreting pgTAP output."""
import unittest

from tap_check import validate


class TapGateTests(unittest.TestCase):
    def test_accepts_complete_plan(self):
        self.assertEqual(validate("1..2\nok 1 - a\nok 2 - b\n"), 2)

    def test_accepts_trailing_plan(self):
        self.assertEqual(validate("ok 1 - a\n1..1\n"), 1)

    def test_rejects_failures_and_incomplete_runs(self):
        for output in (
            "", "1..0", "ok 1 - missing plan", "1..2\nok 1 - truncated",
            "1..1\nnot ok 1 - regression", "1..1\nok 1\nERROR: failed",
            "1..1\nok 1\nFATAL: connection lost", "Bail out! stopped",
            "1..1\nok 1\n1..1", "1..2\nok 1\nok 1",
            "1..1\nok 1\n# Looks like you planned 2 tests but ran 1",
        ):
            with self.subTest(output=output), self.assertRaises(ValueError):
                validate(output)


if __name__ == "__main__":
    unittest.main()
