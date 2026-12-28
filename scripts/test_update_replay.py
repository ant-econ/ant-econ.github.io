#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""update_replay.py 정규장·조기 마감 판정 단위 테스트. 시세 숫자를 만들지 않고 시각·거래량 규칙만 검증한다."""
import os
import sys
import unittest
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import update_replay as ur  # noqa: E402


def epoch_local(day, hm, offset_min):
    dt = datetime.strptime(day + " " + hm, "%Y-%m-%d %H:%M")
    return int((dt - datetime(1970, 1, 1)).total_seconds()) - offset_min * 60


def bars_between(day, start_hm, last_hm, offset_min, volume=100):
    out = []
    t = ur.hms(start_hm)
    end = ur.hms(last_hm)
    while t <= end:
        hm = "%02d:%02d" % (t // 3600, (t % 3600) // 60)
        ts = epoch_local(day, hm, offset_min)
        out.append([ts, 1.0, 1.0, 1.0, 1.0, volume])
        t += 300
    return out


class HoursTests(unittest.TestCase):
    def test_us_trading_periods_detect_christmas_eve_early_close(self):
        meta = {
            "gmtoffset": -18000,
            "tradingPeriods": {
                "regular": [[{
                    "timezone": "EST",
                    "start": epoch_local("2026-12-24", "09:30", -300),
                    "end": epoch_local("2026-12-24", "13:00", -300),
                    "gmtoffset": -18000,
                }]]
            },
        }
        by_day = ur.trading_hours_by_day(meta, "US")
        hours = ur.resolve_hours("US", "2026-12-24", {"offset": -300, "bars": []}, by_day)
        self.assertTrue(hours["early"])
        self.assertEqual(hours["close"], "13:00")
        self.assertEqual(hours["last_bar"], "12:55")
        self.assertEqual(ur.min_regular_bars("US", hours), 40)

    def test_kr_yahoo_1500_is_not_early_close(self):
        meta = {
            "gmtoffset": 32400,
            "tradingPeriods": [[{
                "timezone": "KST",
                "start": epoch_local("2026-12-24", "09:00", 540),
                "end": epoch_local("2026-12-24", "15:00", 540),
                "gmtoffset": 32400,
            }]],
        }
        by_day = ur.trading_hours_by_day(meta, "KR")
        hours = ur.resolve_hours("KR", "2026-12-24", {"offset": 540, "bars": []}, by_day)
        self.assertFalse(hours["early"])
        self.assertEqual(hours["close"], "15:30")
        self.assertEqual(hours["last_bar"], "15:00")
        self.assertEqual(ur.min_regular_bars("KR", hours), 70)


class SessionCompleteTests(unittest.TestCase):
    def test_normal_us_session_still_requires_full_day(self):
        day = {"offset": -300, "bars": bars_between("2026-12-23", "09:30", "15:55", -300)}
        hours = ur.default_hours("US")
        after_close = epoch_local("2026-12-23", "16:05", -300)
        ok, why = ur.session_complete("US", day, day["bars"], hours, "2026-12-23", now_ts=after_close)
        self.assertTrue(ok, why)

        short = {"offset": -300, "bars": bars_between("2026-12-23", "09:30", "12:55", -300)}
        ok, why = ur.session_complete("US", short, short["bars"], hours, "2026-12-23", now_ts=after_close)
        self.assertFalse(ok)
        self.assertIn("incomplete", why)

    def test_early_close_accepts_shortened_complete_session(self):
        hours = {"open": "09:30", "close": "13:00", "last_bar": "12:55", "early": True}
        after_close = epoch_local("2026-12-24", "13:05", -300)
        nasdaq = {"offset": -300, "bars": bars_between("2026-12-24", "09:30", "12:55", -300)}
        ok, why = ur.session_complete("US", nasdaq, nasdaq["bars"], hours, "2026-12-24", now_ts=after_close)
        self.assertTrue(ok, why)

        nyse = {"offset": -300, "bars": bars_between("2026-12-24", "09:30", "12:45", -300)}
        ok, why = ur.session_complete("US", nyse, nyse["bars"], hours, "2026-12-24", now_ts=after_close)
        self.assertTrue(ok, why)

    def test_early_close_rejects_incomplete_and_in_progress(self):
        hours = {"open": "09:30", "close": "13:00", "last_bar": "12:55", "early": True}
        partial = {"offset": -300, "bars": bars_between("2026-12-24", "09:30", "12:00", -300)}
        after_close = epoch_local("2026-12-24", "13:05", -300)
        ok, why = ur.session_complete("US", partial, partial["bars"], hours, "2026-12-24", now_ts=after_close)
        self.assertFalse(ok)

        full = {"offset": -300, "bars": bars_between("2026-12-24", "09:30", "12:55", -300)}
        during = epoch_local("2026-12-24", "12:50", -300)
        ok, why = ur.session_complete("US", full, full["bars"], hours, "2026-12-24", now_ts=during)
        self.assertFalse(ok)
        self.assertIn("in progress", why)

    def test_zero_volume_bars_after_early_close_are_dropped(self):
        hours = {"open": "09:30", "close": "13:00", "last_bar": "12:55", "early": True}
        day = {"offset": -300}
        bars = bars_between("2026-12-24", "09:30", "12:55", -300, volume=50)
        bars += bars_between("2026-12-24", "13:00", "15:55", -300, volume=0)
        bars.append([epoch_local("2026-12-24", "13:00", -300), 1.0, 1.0, 1.0, 1.0, 12])
        trimmed = ur.trim_early_close_bars("US", day, bars, hours)
        last_regular = [b for b in trimmed if ur.hhmm(ur.to_local(b[0], -300)) < "13:00"]
        after = [b for b in trimmed if ur.hhmm(ur.to_local(b[0], -300)) >= "13:00"]
        self.assertEqual(len(last_regular), 42)
        self.assertEqual(len(after), 1)
        self.assertEqual(after[0][5], 12)

    def test_normal_day_keeps_zero_volume_extended_bars(self):
        hours = ur.default_hours("US")
        day = {"offset": -300}
        bars = bars_between("2026-12-23", "09:30", "15:55", -300, volume=10)
        bars += bars_between("2026-12-23", "16:00", "16:10", -300, volume=0)
        kept = ur.trim_early_close_bars("US", day, bars, hours)
        self.assertEqual(len(kept), len(bars))


if __name__ == "__main__":
    unittest.main()
