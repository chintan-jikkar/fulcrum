"""The wage engine (CLAUDE.md §11): hours logged, pay projected, payday recorded.

A projection is never a ledger entry and is never stored: it is computed from the shifts and the
profile on every read. Only confirming a payday writes anything, one ordinary `income` and a
paydays row with the projection as it then stood. All arithmetic is on ints: hours in
hundredths, money in minor units.

Every change to a profile's shifts or paydays first locks the profile row, so a shift cannot
change while its period is being confirmed.
"""

import uuid
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from types import EllipsisType
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.ledger import (
    Payday,
    PayFrequency,
    ShiftLog,
    Transaction,
    TransactionTemplate,
    WageProfile,
)
from app.services import figures, ledger
from app.services.ledger import (
    CASH_BANK,
    MAX_MINOR,
    Conflict,
    NotFound,
    RuleViolation,
    check_year,
)

PERIOD_DAYS = {PayFrequency.weekly: 7, PayFrequency.biweekly: 14}


# --- Arithmetic -----------------------------------------------------------------------------


def start_of(profile: WageProfile, day: date) -> date:
    """The first day of the period containing `day`, counted from the anchor either way."""
    length = PERIOD_DAYS[PayFrequency(profile.pay_frequency)]
    anchor = profile.period_anchor_date
    return anchor + timedelta(days=(day - anchor).days // length * length)


def period_end_and_payday(profile: WageProfile, start: date) -> tuple[date, date]:
    length = PERIOD_DAYS[PayFrequency(profile.pay_frequency)]
    end = start + timedelta(days=length - 1)
    wait = profile.payday_lag_days + profile.holdback_periods * length
    return end, end + timedelta(days=wait)


def pay(profile: WageProfile, shifts: list[ShiftLog]) -> tuple[int, int, int]:
    """(hours in hundredths, gross, net) for one period's shifts. Gross is rounded half up once
    over the whole period, then withholding half up on that."""
    hundredths = cents_x100 = 0
    for shift in shifts:
        n = int(shift.hours * 100)  # numeric(5,2), so exact
        rate = shift.rate_override_minor or profile.hourly_rate_minor
        hundredths += n
        cents_x100 += n * rate
    gross = (cents_x100 + 50) // 100
    withheld = (gross * profile.withholding_bps + 5000) // 10000
    return hundredths, gross, gross - withheld


# --- Checks ---------------------------------------------------------------------------------


def _check_date(rule: str, day: date) -> None:
    if type(day) is not date:
        raise RuleViolation(rule, f"not a usable date: {day}")
    check_year(rule, day)


def _check_minor(rule: str, amount: int) -> None:
    if type(amount) is not int or not 0 < amount <= MAX_MINOR:
        raise RuleViolation(rule, f"amount must be positive cents, got {amount!r}")


def _check_profile(session: Session, user_id: uuid.UUID, fields: dict[str, Any]) -> None:
    """Validates the fields given, and only those: a profile whose account was since archived
    can still be renamed."""
    if "name" in fields and not fields["name"]:
        raise RuleViolation("wage", "give it a name")
    if "hourly_rate_minor" in fields:
        _check_minor("wage", fields["hourly_rate_minor"])
    if "pay_frequency" in fields and fields["pay_frequency"] not in PERIOD_DAYS:
        raise RuleViolation(
            "pay_frequency",
            "weekly or biweekly; semimonthly waits on how its holdback is measured (O-5)",
        )
    if "period_anchor_date" in fields:
        _check_date("period_anchor_date", fields["period_anchor_date"])
    for name, top, words in (
        ("payday_lag_days", 31, "days until payday must be 0 to 31"),
        ("holdback_periods", 4, "pay periods held back must be 0 to 4"),
        ("withholding_bps", 10000, "withholding must be 0 to 100 percent"),
    ):
        if name in fields and (type(fields[name]) is not int or not 0 <= fields[name] <= top):
            raise RuleViolation("wage", words)
    if "default_destination_account_id" in fields:
        ledger._account(
            session,
            user_id,
            fields["default_destination_account_id"],
            CASH_BANK,
            TransactionTemplate.income,
            "destination",
        )
    if "category_id" in fields:
        ledger._category(session, user_id, fields["category_id"], TransactionTemplate.income)


# --- Profiles -------------------------------------------------------------------------------


def get_profile(session: Session, user_id: uuid.UUID, profile_id: uuid.UUID) -> WageProfile:
    """The user's profile, locked for the change. Another user's is NotFound (§7)."""
    profile = session.scalars(
        select(WageProfile)
        .where(WageProfile.id == profile_id, WageProfile.user_id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one_or_none()
    if profile is None:
        raise NotFound(f"wage profile {profile_id}")
    return profile


def create_profile(session: Session, user_id: uuid.UUID, **fields: Any) -> WageProfile:
    """`fields` are the WageProfile columns a user sets, all of them."""
    fields["name"] = fields["name"].strip()
    _check_profile(session, user_id, fields)
    new_id = session.scalar(
        insert(WageProfile)
        .values(user_id=user_id, **fields)
        .on_conflict_do_nothing()  # the unique index on (user_id, lower(name))
        .returning(WageProfile.id)
    )
    if new_id is None:
        raise Conflict(f"a job named {fields['name']!r} already exists")
    return session.get_one(WageProfile, new_id)


def _live_paydays(user_id: uuid.UUID) -> Any:
    """Confirmed periods whose income still stands; a voided one counts as unconfirmed."""
    return (
        select(Payday)
        .join(Transaction, Transaction.id == Payday.transaction_id)
        .where(Payday.user_id == user_id, Transaction.voided_at.is_(None))
    )


def edit_profile(
    session: Session, user_id: uuid.UUID, profile_id: uuid.UUID, **changes: Any
) -> WageProfile:
    """Change any of the columns a user sets. The pay calendar (frequency, anchor) is fixed
    while a confirmed payday stands, since its period is counted from them."""
    profile = get_profile(session, user_id, profile_id)
    if "name" in changes:
        changes["name"] = changes["name"].strip()
    _check_profile(session, user_id, changes)
    calendar = ("pay_frequency", "period_anchor_date")
    if any(k in changes and changes[k] != getattr(profile, k) for k in calendar):
        confirmed = _live_paydays(user_id).where(Payday.profile_id == profile_id).limit(1)
        if session.scalars(confirmed).first() is not None:
            raise Conflict("a confirmed payday uses these pay periods; cross out its income first")
    try:
        with session.begin_nested():
            for key, value in changes.items():
                setattr(profile, key, value)
            session.flush()
    except IntegrityError:  # the unique index on (user_id, lower(name))
        raise Conflict(f"a job named {changes.get('name')!r} already exists") from None
    return profile


# --- Shifts ---------------------------------------------------------------------------------


def _check_shift(worked_on: date, hours: Decimal, rate_override_minor: int | None) -> None:
    _check_date("worked_on", worked_on)
    if not 0 < hours <= 24 or hours != round(hours, 2):
        raise RuleViolation("shift", f"hours must be over 0, at most 24, to 2 places: {hours}")
    if rate_override_minor is not None:
        _check_minor("shift", rate_override_minor)


def _unconfirmed(session: Session, profile: WageProfile, day: date) -> None:
    """A confirmed period's shifts are what its projection was made from, so they are frozen."""
    start = start_of(profile, day)
    q = _live_paydays(profile.user_id).where(
        Payday.profile_id == profile.id, Payday.period_start == start
    )
    if session.scalars(q).first() is not None:
        raise Conflict(
            f"the pay period from {start:%b} {start.day}, {start.year} is confirmed; "
            "cross out its income first"
        )


def create_shift(
    session: Session,
    user_id: uuid.UUID,
    *,
    profile_id: uuid.UUID,
    worked_on: date,
    hours: Decimal,
    rate_override_minor: int | None = None,
    note: str = "",
) -> ShiftLog:
    _check_shift(worked_on, hours, rate_override_minor)
    profile = get_profile(session, user_id, profile_id)
    if not profile.is_active:
        raise RuleViolation("shift", f"{profile.name} is archived; unarchive it first")
    _unconfirmed(session, profile, worked_on)
    shift = ShiftLog(
        user_id=user_id,
        profile_id=profile_id,
        worked_on=worked_on,
        hours=hours,
        rate_override_minor=rate_override_minor,
        note=note,
    )
    session.add(shift)
    session.flush()
    return shift


def _shift_and_profile(
    session: Session, user_id: uuid.UUID, shift_id: uuid.UUID
) -> tuple[ShiftLog, WageProfile]:
    """The shift, read again once its profile is locked, so a concurrent change is seen."""
    q = (
        select(ShiftLog)
        .where(ShiftLog.id == shift_id, ShiftLog.user_id == user_id)
        .execution_options(populate_existing=True)
    )
    shift = session.scalars(q).one_or_none()
    if shift is not None:
        profile = get_profile(session, user_id, shift.profile_id)
        shift = session.scalars(q).one_or_none()
    if shift is None:
        raise NotFound(f"shift {shift_id}")
    _unconfirmed(session, profile, shift.worked_on)
    return shift, profile


def edit_shift(
    session: Session,
    user_id: uuid.UUID,
    shift_id: uuid.UUID,
    *,
    worked_on: date | None = None,
    hours: Decimal | None = None,
    rate_override_minor: int | None | EllipsisType = ...,  # None goes back to the job's rate
    note: str | None = None,
) -> ShiftLog:
    shift, profile = _shift_and_profile(session, user_id, shift_id)
    day = shift.worked_on if worked_on is None else worked_on
    worked = shift.hours if hours is None else hours
    rate = (
        shift.rate_override_minor
        if isinstance(rate_override_minor, EllipsisType)
        else rate_override_minor
    )
    _check_shift(day, worked, rate)
    _unconfirmed(session, profile, day)  # and not moved into a confirmed one
    shift.worked_on, shift.hours, shift.rate_override_minor = day, worked, rate
    if note is not None:
        shift.note = note
    session.flush()
    return shift


def delete_shift(session: Session, user_id: uuid.UUID, shift_id: uuid.UUID) -> None:
    """A hard delete: a shift is a log, not a ledger row."""
    shift, _ = _shift_and_profile(session, user_id, shift_id)
    session.delete(shift)
    session.flush()


# --- Paydays --------------------------------------------------------------------------------


@dataclass(frozen=True)
class Period:
    """One pay period of one profile. A confirmed one shows the projection as it was stored."""

    profile: WageProfile
    start: date
    end: date
    payday_on: date
    status: str  # open | expected | due | confirmed
    hundredths: int
    gross: int
    net: int
    payday: Payday | None


def _period(
    profile: WageProfile, start: date, shifts: list[ShiftLog], payday: Payday | None, today: date
) -> Period:
    end, payday_on = period_end_and_payday(profile, start)
    hundredths, gross, net = pay(profile, shifts)
    if payday is not None:
        end, payday_on = payday.period_end, payday.projected_on
        gross, net = payday.projected_gross_minor, payday.projected_net_minor
        status = "confirmed"
    elif end >= today:
        status = "open"
    else:
        status = "expected" if payday_on > today else "due"
    return Period(profile, start, end, payday_on, status, hundredths, gross, net, payday)


def periods(session: Session, user_id: uuid.UUID) -> list[Period]:
    """Every period with shifts, plus each active job's current one, newest first.
    ponytail: reads every shift each time; filter by date once there are years of them."""
    today = figures.today(session, user_id)
    profiles = {
        p.id: p for p in session.scalars(select(WageProfile).where(WageProfile.user_id == user_id))
    }
    found: dict[tuple[uuid.UUID, date], list[ShiftLog]] = {
        (p.id, start_of(p, today)): [] for p in profiles.values() if p.is_active
    }
    for shift in session.scalars(select(ShiftLog).where(ShiftLog.user_id == user_id)):
        key = (shift.profile_id, start_of(profiles[shift.profile_id], shift.worked_on))
        found.setdefault(key, []).append(shift)
    paid = {(d.profile_id, d.period_start): d for d in session.scalars(_live_paydays(user_id))}
    out = [
        _period(profiles[pid], start, shifts, paid.get((pid, start)), today)
        for (pid, start), shifts in found.items()
    ]
    return sorted(out, key=lambda p: (-p.start.toordinal(), p.profile.name))


def confirm(
    session: Session,
    user_id: uuid.UUID,
    profile_id: uuid.UUID,
    *,
    period_start: date,
    amount_minor: int,
    occurred_on: date,
    account_id: uuid.UUID | None = None,
    already_counted: bool = False,
) -> Period:
    """The money arrived: write the income at the actual amount and remember the projection."""
    start = period_start
    profile = get_profile(session, user_id, profile_id)
    _check_date("period_start", start)
    if start != start_of(profile, start):
        raise RuleViolation("period_start", f"{start} does not start a pay period")
    end, payday_on = period_end_and_payday(profile, start)
    today = figures.today(session, user_id)
    if end >= today:
        raise RuleViolation("period_start", f"the period runs to {end} and has not ended")
    shifts = list(
        session.scalars(
            select(ShiftLog).where(
                ShiftLog.user_id == user_id,
                ShiftLog.profile_id == profile_id,
                ShiftLog.worked_on.between(start, end),
            )
        )
    )
    if not shifts:
        raise RuleViolation("period_start", "no shifts in that period")
    row = session.scalars(
        select(Payday).where(Payday.profile_id == profile_id, Payday.period_start == start)
    ).one_or_none()
    if row is not None:
        live = _live_paydays(user_id).where(Payday.id == row.id)
        if session.scalars(live).first() is not None:
            raise Conflict(f"the pay period from {start} is already confirmed")
    _, gross, net = pay(profile, shifts)
    if gross > MAX_MINOR:
        raise RuleViolation("wage", "the projected pay is too large to store")
    txn = ledger.income(
        session,
        user_id,
        dest_id=account_id or profile.default_destination_account_id,
        amount_minor=amount_minor,
        category_id=profile.category_id,
        occurred_on=occurred_on,
        memo=profile.name,
    )
    if already_counted:
        ledger.mark_already_counted(session, user_id, txn)
    if row is None:  # else its income was voided, and this replaces it
        row = Payday(user_id=user_id, profile_id=profile_id, period_start=start)
        session.add(row)
    row.period_end, row.projected_on = end, payday_on
    row.projected_gross_minor, row.projected_net_minor = gross, net
    row.actual_minor, row.transaction_id = amount_minor, txn.id
    session.flush()
    return _period(profile, start, shifts, row, today)
