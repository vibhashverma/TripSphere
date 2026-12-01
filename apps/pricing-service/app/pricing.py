"""Pure pricing logic. All money is Decimal; floats never touch an amount.

Formula (per room, per night):
    nightly = base_rate x seasonal_multiplier x (1 + weekend_uplift if Fri/Sat night)
    nightly += max(adults - base_occupancy, 0) x extra_adult_fee + children x child_fee
    nightly  = round(nightly, currency exponent)           # line-level rounding
subtotal   = sum(nightly) x units
discount   = round(subtotal x min(rate_plan% + long_stay%, max_total_discount%), exp)
taxable    = subtotal - discount
tax        = round(taxable x tax_rate, exp)
total      = taxable + tax
Rounding: ROUND_HALF_UP (documented; matches how most hotel PMS display prices).
If several seasonal rules cover one night, the HIGHEST multiplier wins (documented assumption).
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

ZERO_DECIMAL_CURRENCIES = {"JPY", "KRW", "VND"}
SUPPORTED_CURRENCIES = {"USD", "EUR", "GBP", "INR", "JPY", "AUD", "CAD"}


@dataclass(frozen=True)
class PricingConfig:
    weekend_uplift: Decimal = Decimal(os.getenv("PRICING_WEEKEND_UPLIFT", "0.10"))  # Fri & Sat nights
    long_stay_nights: int = int(os.getenv("PRICING_LONG_STAY_NIGHTS", "7"))
    long_stay_discount_pct: Decimal = Decimal(os.getenv("PRICING_LONG_STAY_PCT", "5"))
    max_total_discount_pct: Decimal = Decimal(os.getenv("PRICING_MAX_DISCOUNT_PCT", "50"))
    max_nights: int = 60


CONFIG = PricingConfig()


def exponent(currency: str) -> Decimal:
    return Decimal(1) if currency in ZERO_DECIMAL_CURRENCIES else Decimal("0.01")


def money(v: Decimal, currency: str) -> Decimal:
    return v.quantize(exponent(currency), rounding=ROUND_HALF_UP)


def fmt(v: Decimal, currency: str) -> str:
    return str(money(v, currency))


def seasonal_multiplier(d: date, rules: list[dict]) -> tuple[Decimal, str | None]:
    best, name = Decimal(1), None
    for r in rules:
        if r["start_date"] <= d <= r["end_date"] and r["multiplier"] >= best:
            if r["multiplier"] > best or name is None:
                best, name = r["multiplier"], r.get("name")
    return best, name


def quote(
    *,
    currency: str,
    nights: list[dict],  # [{date: date, base_rate: Decimal}]
    seasonal_rules: list[dict],
    adults: int,
    children: int,
    units: int,
    base_occupancy: int,
    extra_adult_fee: Decimal,
    child_fee: Decimal,
    discount_percent: Decimal,
    tax_rate: Decimal,
    config: PricingConfig = CONFIG,
) -> dict:
    cur = currency.upper()
    lines = []
    subtotal = Decimal(0)
    for n in nights:
        d: date = n["date"]
        mult, season = seasonal_multiplier(d, seasonal_rules)
        rate = n["base_rate"] * mult
        weekend = d.weekday() in (4, 5)  # Fri, Sat
        if weekend:
            rate *= 1 + config.weekend_uplift
        rate += max(adults - base_occupancy, 0) * extra_adult_fee + children * child_fee
        rate = money(rate, cur)
        subtotal += rate
        lines.append({"date": d.isoformat(), "base_rate": fmt(n["base_rate"], cur), "season": season, "weekend": weekend, "nightly_rate": fmt(rate, cur)})
    subtotal = subtotal * units
    pct = discount_percent + (config.long_stay_discount_pct if len(nights) >= config.long_stay_nights else Decimal(0))
    pct = min(pct, config.max_total_discount_pct)
    discount = money(subtotal * pct / 100, cur)
    taxable = subtotal - discount
    tax = money(taxable * tax_rate, cur)
    total = taxable + tax
    return {
        "currency": cur,
        "nights": len(nights),
        "units": units,
        "lines": lines,
        "subtotal": fmt(subtotal, cur),
        "discount_percent": str(pct),
        "discount": fmt(discount, cur),
        "tax_rate": str(tax_rate),
        "tax": fmt(tax, cur),
        "total": fmt(total, cur),
    }


def cancellation_fee(
    *,
    currency: str,
    total_amount: Decimal,
    check_in: date,
    cancelled_at: datetime,
    timezone: str,
    free_until_days: int,
    late_fee_percent: Decimal,
    noshow_fee_percent: Decimal,
    refundable: bool,
) -> dict:
    """Free cancellation deadline = local midnight starting (check_in - free_until_days).
    After check-in day starts -> no-show percent. Non-refundable plans always pay 100%.
    `cancelled_at` must be timezone-aware; evaluated in the property's timezone."""
    if cancelled_at.tzinfo is None:
        raise ValueError("cancelled_at must be timezone-aware")
    tz = ZoneInfo(timezone)
    local_now = cancelled_at.astimezone(tz)
    deadline = datetime.combine(check_in - timedelta(days=free_until_days), time(0, 0), tzinfo=tz)
    checkin_start = datetime.combine(check_in, time(0, 0), tzinfo=tz)
    if not refundable:
        pct, tier = Decimal(100), "non_refundable"
    elif local_now >= checkin_start:
        pct, tier = noshow_fee_percent, "no_show"
    elif local_now > deadline:
        pct, tier = late_fee_percent, "late"
    else:
        pct, tier = Decimal(0), "free"
    cur = currency.upper()
    fee = money(total_amount * pct / 100, cur)
    return {
        "tier": tier,
        "fee_percent": str(pct),
        "fee": fmt(fee, cur),
        "refund": fmt(total_amount - fee, cur),
        "free_cancellation_deadline": deadline.isoformat(),
        "evaluated_at_local": local_now.isoformat(),
    }
