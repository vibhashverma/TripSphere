"""Small performance + correctness benchmark: python benchmark.py"""
import time
from datetime import date, timedelta
from decimal import Decimal

from app import pricing

nights = [{"date": date(2027, 1, 1) + timedelta(days=i), "base_rate": Decimal("123.45")} for i in range(14)]
rules = [{"name": "peak", "start_date": date(2027, 1, 5), "end_date": date(2027, 1, 9), "multiplier": Decimal("1.3")}]
N = 5000
t = time.perf_counter()
for _ in range(N):
    q = pricing.quote(currency="USD", nights=nights, seasonal_rules=rules, adults=3, children=1, units=1,
                      base_occupancy=2, extra_adult_fee=Decimal("15"), child_fee=Decimal("5"),
                      discount_percent=Decimal("10"), tax_rate=Decimal("0.12"))
dt = time.perf_counter() - t
# correctness invariant: total == subtotal - discount + tax, exactly
assert Decimal(q["total"]) == Decimal(q["subtotal"]) - Decimal(q["discount"]) + Decimal(q["tax"])
print(f"{N} quotes (14 nights each) in {dt:.3f}s -> {dt / N * 1000:.3f} ms/quote; invariant OK; sample total={q['total']}")
