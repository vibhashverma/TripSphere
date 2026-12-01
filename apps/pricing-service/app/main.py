from __future__ import annotations

import logging
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from . import pricing

logging.basicConfig(level=logging.INFO, format='{"level":"%(levelname)s","svc":"pricing","msg":"%(message)s"}')
log = logging.getLogger("pricing")

app = FastAPI(title="TripSphere Pricing Service", version="1.0.0")

Money = Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=2)]


class NightIn(BaseModel):
    date: date
    base_rate: Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=2)]


class SeasonRule(BaseModel):
    name: str | None = None
    start_date: date
    end_date: date
    multiplier: Annotated[Decimal, Field(gt=0, le=10)]

    @model_validator(mode="after")
    def _order(self):
        if self.end_date < self.start_date:
            raise ValueError("end_date before start_date")
        return self


class QuoteIn(BaseModel):
    currency: str = Field(pattern=r"^[A-Za-z]{3}$")
    nights: list[NightIn] = Field(min_length=1, max_length=pricing.CONFIG.max_nights)
    seasonal_rules: list[SeasonRule] = []
    adults: int = Field(ge=1, le=20)
    children: int = Field(ge=0, le=20, default=0)
    units: int = Field(ge=1, le=10, default=1)
    base_occupancy: int = Field(ge=1, le=20, default=2)
    extra_adult_fee: Money = Decimal(0)
    child_fee: Money = Decimal(0)
    discount_percent: Annotated[Decimal, Field(ge=0, le=90)] = Decimal(0)
    tax_rate: Annotated[Decimal, Field(ge=0, lt=1)] = Decimal("0.10")

    @field_validator("currency")
    @classmethod
    def _cur(cls, v: str):
        if v.upper() not in pricing.SUPPORTED_CURRENCIES:
            raise ValueError("unsupported currency")
        return v.upper()

    @model_validator(mode="after")
    def _dates(self):
        ds = [n.date for n in self.nights]
        if len(set(ds)) != len(ds):
            raise ValueError("duplicate night dates")
        return self


class CancelIn(BaseModel):
    currency: str
    total_amount: Money
    check_in: date
    cancelled_at: datetime
    timezone: str = "UTC"
    free_until_days: int = Field(ge=0, le=365)
    late_fee_percent: Annotated[Decimal, Field(ge=0, le=100)]
    noshow_fee_percent: Annotated[Decimal, Field(ge=0, le=100)] = Decimal(100)
    refundable: bool = True

    @field_validator("cancelled_at")
    @classmethod
    def _aware(cls, v: datetime):
        if v.tzinfo is None:
            raise ValueError("cancelled_at must include a timezone offset")
        return v

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str):
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("unknown timezone")
        return v

    @field_validator("currency")
    @classmethod
    def _cur(cls, v: str):
        if v.upper() not in pricing.SUPPORTED_CURRENCIES:
            raise ValueError("unsupported currency")
        return v.upper()


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    resp = await call_next(request)
    resp.headers["x-request-id"] = rid
    log.info("%s %s %s rid=%s", request.method, request.url.path, resp.status_code, rid)
    return resp


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception):
    log.exception("unhandled")
    return JSONResponse(status_code=500, content={"error": {"code": "internal_error", "message": "Internal error"}})


@app.get("/health")
def health():
    return {"status": "ok", "service": "pricing"}


@app.get("/ready")
def ready():
    return {"status": "ready"}


@app.post("/v1/quote")
def quote(body: QuoteIn):
    return pricing.quote(
        currency=body.currency,
        nights=[n.model_dump() for n in body.nights],
        seasonal_rules=[r.model_dump() for r in body.seasonal_rules],
        adults=body.adults,
        children=body.children,
        units=body.units,
        base_occupancy=body.base_occupancy,
        extra_adult_fee=body.extra_adult_fee,
        child_fee=body.child_fee,
        discount_percent=body.discount_percent,
        tax_rate=body.tax_rate,
    )


@app.post("/v1/cancellation-fee")
def cancellation_fee(body: CancelIn):
    return pricing.cancellation_fee(**body.model_dump())
