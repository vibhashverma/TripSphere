from datetime import date, datetime, timezone
from decimal import Decimal

from fastapi.testclient import TestClient

from app.main import app
from app import pricing

client = TestClient(app)


def base_payload(**over):
    p = {
        "currency": "USD",
        "nights": [{"date": "2027-03-01", "base_rate": "100.00"}, {"date": "2027-03-02", "base_rate": "100.00"}],
        "adults": 2, "children": 0, "units": 1, "tax_rate": "0.10",
    }
    p.update(over)
    return p


def test_basic_quote_exact_decimal():
    r = client.post("/v1/quote", json=base_payload())
    assert r.status_code == 200
    b = r.json()
    assert b["subtotal"] == "200.00" and b["tax"] == "20.00" and b["total"] == "220.00"


def test_no_float_error_on_classic_case():
    # 0.1 + 0.2 style trap: 3 nights x 33.33 x 10% tax
    nights = [{"date": f"2027-03-0{i}", "base_rate": "33.33"} for i in (1, 2, 3)]
    b = client.post("/v1/quote", json=base_payload(nights=nights, tax_rate="0.10")).json()
    assert b["subtotal"] == "99.99" and b["tax"] == "10.00" and b["total"] == "109.99"


def test_weekend_uplift_applies_fri_sat_only():
    # 2027-03-05 is Friday, 03-07 is Sunday
    nights = [{"date": "2027-03-05", "base_rate": "100.00"}, {"date": "2027-03-07", "base_rate": "100.00"}]
    b = client.post("/v1/quote", json=base_payload(nights=nights, tax_rate="0")).json()
    assert [l["nightly_rate"] for l in b["lines"]] == ["110.00", "100.00"]


def test_seasonal_highest_multiplier_wins():
    rules = [
        {"name": "Summer", "start_date": "2027-03-01", "end_date": "2027-03-31", "multiplier": "1.2"},
        {"name": "Festival", "start_date": "2027-03-01", "end_date": "2027-03-01", "multiplier": "1.5"},
    ]
    b = client.post("/v1/quote", json=base_payload(seasonal_rules=rules, tax_rate="0")).json()
    assert b["lines"][0]["nightly_rate"] == "150.00" and b["lines"][0]["season"] == "Festival"
    assert b["lines"][1]["nightly_rate"] == "120.00"


def test_occupancy_and_units():
    b = client.post("/v1/quote", json=base_payload(adults=3, children=1, units=2, extra_adult_fee="20.00", child_fee="10.00", tax_rate="0")).json()
    # per night 100 + 20 + 10 = 130; 2 nights; 2 rooms
    assert b["subtotal"] == "520.00"


def test_discounts_stack_and_long_stay():
    nights = [{"date": date(2027, 4, d).isoformat(), "base_rate": "100.00"} for d in range(1, 8)]  # 7 nights
    b = client.post("/v1/quote", json=base_payload(nights=nights, discount_percent="10", tax_rate="0")).json()
    assert b["discount_percent"] == "15.00" or b["discount_percent"] == "15"


def test_discount_cap():
    nights = [{"date": date(2027, 4, d).isoformat(), "base_rate": "100.00"} for d in range(1, 8)]
    b = client.post("/v1/quote", json=base_payload(nights=nights, discount_percent="90", tax_rate="0")).json()
    assert b["discount_percent"] == "50"


def test_zero_decimal_currency():
    b = client.post("/v1/quote", json=base_payload(currency="JPY", nights=[{"date": "2027-03-01", "base_rate": "10000"}], tax_rate="0.10")).json()
    assert b["total"] == "11000"


def test_invalid_inputs_rejected():
    assert client.post("/v1/quote", json=base_payload(currency="XXX")).status_code == 422
    assert client.post("/v1/quote", json=base_payload(nights=[])).status_code == 422
    assert client.post("/v1/quote", json=base_payload(adults=0)).status_code == 422
    assert client.post("/v1/quote", json=base_payload(tax_rate="1.5")).status_code == 422
    dup = [{"date": "2027-03-01", "base_rate": "1"}, {"date": "2027-03-01", "base_rate": "1"}]
    assert client.post("/v1/quote", json=base_payload(nights=dup)).status_code == 422
    neg = [{"date": "2027-03-01", "base_rate": "-5"}]
    assert client.post("/v1/quote", json=base_payload(nights=neg)).status_code == 422


def cancel(**over):
    p = {"currency": "USD", "total_amount": "300.00", "check_in": "2027-06-10", "cancelled_at": "2027-05-01T10:00:00+00:00",
         "timezone": "UTC", "free_until_days": 3, "late_fee_percent": "50"}
    p.update(over)
    return client.post("/v1/cancellation-fee", json=p)


def test_cancel_free():
    b = cancel().json()
    assert b["tier"] == "free" and b["fee"] == "0.00" and b["refund"] == "300.00"


def test_cancel_late_fee():
    b = cancel(cancelled_at="2027-06-08T10:00:00+00:00").json()
    assert b["tier"] == "late" and b["fee"] == "150.00" and b["refund"] == "150.00"


def test_cancel_noshow_and_nonrefundable():
    assert cancel(cancelled_at="2027-06-10T12:00:00+00:00").json()["tier"] == "no_show"
    b = cancel(refundable=False).json()
    assert b["fee"] == "300.00" and b["refund"] == "0.00"


def test_cancel_timezone_boundary():
    # Deadline: 2027-06-07 00:00 in Asia/Tokyo == 2027-06-06T15:00Z. 14:59Z is free, 15:01Z is late.
    free = cancel(timezone="Asia/Tokyo", cancelled_at="2027-06-06T14:59:00+00:00").json()
    late = cancel(timezone="Asia/Tokyo", cancelled_at="2027-06-06T15:01:00+00:00").json()
    assert free["tier"] == "free" and late["tier"] == "late"


def test_cancel_validation():
    assert cancel(cancelled_at="2027-05-01T10:00:00").status_code == 422  # naive datetime
    assert cancel(timezone="Mars/Base").status_code == 422
    assert cancel(late_fee_percent="150").status_code == 422


def test_health():
    assert client.get("/health").json()["status"] == "ok"
