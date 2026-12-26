"""Splitting a bill (D-078): your share is a spend, each friend's share a lend on the same
funding account (§4 notes). Shared items are split by units; the rest of the bill is yours."""

from fractions import Fraction

import pytest
from hypothesis import given
from hypothesis import strategies as st

from app.services.ledger import RuleViolation
from app.services.split import Item, allocate
from tests.test_api import Caller


def test_allocate_by_units_the_rest_of_the_bill_is_mine() -> None:
    # 12 cases of water for $30: 2 + 2 + 3 for friends, 5 for me; the rest of the $100 is mine.
    mine, theirs = allocate(10000, [Item(3000, my_units=5, units={"t": 2, "a": 2, "s": 3})])

    assert theirs == {"t": 500, "a": 500, "s": 750}
    assert mine == 10000 - 1750


def test_allocate_rounds_friends_down_and_the_payer_keeps_the_cents() -> None:
    mine, theirs = allocate(1000, [Item(1000, my_units=1, units={"a": 1, "b": 1})])

    assert theirs == {"a": 333, "b": 333}
    assert mine == 334
    assert mine + sum(theirs.values()) == 1000  # never a cent lost or made up


def test_allocate_adds_up_across_items() -> None:
    mine, theirs = allocate(
        5000,
        [Item(1200, my_units=0, units={"a": 1, "b": 1}), Item(900, my_units=1, units={"a": 2})],
    )

    assert theirs == {"a": 600 + 600, "b": 600}
    assert mine == 5000 - 1800


@pytest.mark.parametrize(
    ("total", "items"),
    [
        (1000, []),  # nobody to split with
        (1000, [Item(1000, my_units=1, units={})]),  # an item with no friend in it
        (1000, [Item(1200, my_units=1, units={"a": 1})]),  # items cost more than the bill
        (1000, [Item(0, my_units=1, units={"a": 1})]),
        (1000, [Item(500, my_units=1, units={"a": 0})]),
        (1000, [Item(500, my_units=-1, units={"a": 1})]),
        (0, [Item(0, my_units=1, units={"a": 1})]),
    ],
)
def test_allocate_refuses_what_cannot_be_split(total: int, items: list[Item]) -> None:
    with pytest.raises(RuleViolation):
        allocate(total, items)


def test_allocate_the_rest_of_a_grocery_bill_with_a_crate_and_something_only_mine() -> None:
    # $96.41. An $18.00 crate: Wes 2 shares, Jonah 1, me none: 1200 and 600. $22.50 only mine.
    # The rest is 9641 - 1800 - 2250 = 5591, four ways: 5591 // 4 = 1397 each, I keep 3 cents.
    crate = Item(1800, my_units=0, units={"w": 2, "j": 1})
    only_mine = Item(2250, my_units=1, units={})
    rest = Item(None, my_units=1, units={"w": 1, "j": 1, "p": 1})

    for items in ([crate, only_mine, rest], [rest, only_mine, crate]):  # order changes nothing
        mine, theirs = allocate(9641, items)

        assert theirs == {"w": 1200 + 1397, "j": 600 + 1397, "p": 1397}
        assert mine == 9641 - 5991 == 3650


def test_allocate_the_rest_of_a_dinner_after_the_drinks() -> None:
    # $382.14, of which drinks $76.80 five ways: 7680 // 5 = 1536 each (me and a, b, c, d).
    # The rest is 38214 - 7680 = 30534, six ways (e too): 30534 // 6 = 5089 each, exactly.
    # a to d: 1536 + 5089 = 6625. e: 5089. Me: 38214 - 4 * 6625 - 5089 = 6625.
    drinks = Item(7680, my_units=1, units=dict.fromkeys("abcd", 1))
    rest = Item(None, my_units=1, units=dict.fromkeys("abcde", 1))

    mine, theirs = allocate(38214, [drinks, rest])

    assert theirs == {"a": 6625, "b": 6625, "c": 6625, "d": 6625, "e": 5089}
    assert mine == 6625


@pytest.mark.parametrize(
    ("total", "items"),
    [
        (1000, [Item(None, 1, {"a": 1}), Item(None, 1, {"a": 1})]),  # two rests
        (1000, [Item(1000, 1, {"a": 1}), Item(None, 1, {"a": 1})]),  # nothing left
        (1000, [Item(1200, 1, {"a": 1}), Item(None, 1, {"a": 1})]),  # less than nothing
        (1000, [Item(500, 0, {}), Item(None, 1, {"a": 1})]),  # nobody had it
        (1000, [Item(None, 1, {})]),  # no friend anywhere
    ],
)
def test_allocate_refuses_a_rest_that_cannot_be_split(total: int, items: list[Item]) -> None:
    with pytest.raises(RuleViolation):
        allocate(total, items)


@given(
    parts=st.lists(
        st.tuples(
            st.integers(1, 10**9),
            st.integers(0, 9),
            st.dictionaries(st.sampled_from("abcd"), st.integers(1, 9)),
        ).filter(lambda p: p[1] or p[2]),
        max_size=5,
    ),
    rest=st.integers(1, 10**9),
    mine=st.integers(0, 9),
    friends=st.dictionaries(st.sampled_from("abcd"), st.integers(1, 9), min_size=1),
)
def test_shares_add_up_to_the_bill_and_no_friend_pays_a_cent_too_much(
    parts: list[tuple[int, int, dict[str, int]]], rest: int, mine: int, friends: dict[str, int]
) -> None:
    total = rest + sum(n for n, _, _ in parts)
    my_share, theirs = allocate(total, [Item(None, mine, friends), *(Item(*p) for p in parts)])

    assert my_share + sum(theirs.values()) == total
    everything = [(rest, mine, friends), *parts]
    for who, share in theirs.items():
        exact = sum(Fraction(n * u.get(who, 0), m + sum(u.values())) for n, m, u in everything)
        assert exact - len(everything) < share <= exact


# --- Over HTTP --------------------------------------------------------------------------------


def _setup(me: Caller) -> tuple[str, str, str, str]:
    card = me.account("Card", "credit_card", limit_minor=500000)
    t = me.post("/counterparties", name="Tara")["id"]
    a = me.post("/counterparties", name="Avi")["id"]
    return card, t, a, me.cat["Groceries"]


def _body(me: Caller, card: str, t: str, a: str, food: str, **extra: object) -> dict[str, object]:
    return {
        "amount_minor": 10000,
        "occurred_on": me.today.isoformat(),
        "memo": "Walmart groceries",
        "funding_id": card,
        "category_id": food,
        "items": [
            {"amount_minor": 3000, "my_units": 5, "units": [{"counterparty_id": t, "units": 2}]},
            {"amount_minor": 1000, "my_units": 0, "units": [{"counterparty_id": a, "units": 1}]},
        ],
        **extra,
    }


def test_preview_shows_the_shares_and_writes_nothing(me: Caller) -> None:
    card, t, a, food = _setup(me)

    r = me.post_raw("/transactions/split", **_body(me, card, t, a, food, preview=True))

    assert r.status_code == 200, r.text
    out = r.json()
    assert out["mine"]["minor"] == 10000 - 857 - 1000
    assert [(s["name"], s["amount"]["minor"]) for s in out["shares"]] == [
        ("Tara", 857),  # 3000 × 2/7 = 857.14, rounded down
        ("Avi", 1000),
    ]
    assert out["transaction_ids"] == []
    assert me.get("/transactions") == []


def test_saving_writes_my_spend_and_a_lend_per_friend(me: Caller) -> None:
    card, t, a, food = _setup(me)

    r = me.post_raw("/transactions/split", **_body(me, card, t, a, food))

    assert r.status_code == 201, r.text
    assert len(r.json()["transaction_ids"]) == 3
    rows = me.get("/transactions")
    assert sorted((x["template"], x["amount"]["minor"], x["memo"]) for x in rows) == [
        ("lend", 857, "Walmart groceries"),
        ("lend", 1000, "Walmart groceries"),
        ("spend", 8143, "Walmart groceries"),
    ]
    friends = {f["name"]: f["position"]["minor"] for f in me.get("/summary")["friends"]}
    assert friends == {"Tara": 857, "Avi": 1000}
    card_row = next(x for x in me.get("/accounts") if x["id"] == card)
    assert card_row["balance"]["minor"] == 10000  # the card paid the whole bill
    food_total = next(c for c in me.get("/summary")["month"]["categories"] if c["id"] == food)
    assert food_total["total"]["minor"] == 8143  # only my share is spending


def test_when_friends_cover_it_all_there_is_no_spend(me: Caller) -> None:
    card, t, _, food = _setup(me)
    body = _body(me, card, t, t, food)
    body["amount_minor"] = 1000
    body["items"] = [
        {"amount_minor": 1000, "my_units": 0, "units": [{"counterparty_id": t, "units": 1}]}
    ]

    r = me.post_raw("/transactions/split", **body)

    assert r.status_code == 201, r.text
    assert [x["template"] for x in me.get("/transactions")] == ["lend"]


def test_split_refusals(me: Caller) -> None:
    card, t, a, food = _setup(me)
    twice = _body(me, card, t, a, food)
    twice["items"] = [
        {
            "amount_minor": 1000,
            "my_units": 0,
            "units": [{"counterparty_id": t, "units": 1}, {"counterparty_id": t, "units": 1}],
        }
    ]
    over = _body(me, card, t, a, food)
    over["amount_minor"] = 3500  # items are 4000

    assert me.post_raw("/transactions/split", **twice).status_code == 422
    assert me.post_raw("/transactions/split", **over).status_code == 422
    assert me.get("/transactions") == []  # nothing half-written


def test_a_split_with_someone_elses_person_is_404_and_writes_nothing(
    me: Caller, api: object, engine: object
) -> None:
    from tests.test_api import Caller as C

    them = C(api, engine)  # type: ignore[arg-type]
    theirs = them.post("/counterparties", name="Raj")["id"]
    card, t, _, food = _setup(me)

    r = me.post_raw("/transactions/split", **_body(me, card, t, theirs, food))

    assert r.status_code == 404
    assert me.get("/transactions") == []


def test_a_rest_and_an_only_mine_item_preview_what_is_written(me: Caller) -> None:
    card, t, a, food = _setup(me)
    body = _body(me, card, t, a, food)
    body["items"] = [
        {"amount_minor": None, "my_units": 1, "units": [{"counterparty_id": t, "units": 1}]},
        {"amount_minor": 1800, "my_units": 0, "units": [{"counterparty_id": a, "units": 1}]},
        {"amount_minor": 2250, "my_units": 1, "units": []},
    ]

    preview = me.post_raw("/transactions/split", **{**body, "preview": True}).json()
    r = me.post_raw("/transactions/split", **body)

    assert r.status_code == 201, r.text
    out = r.json()
    assert (out["mine"], out["shares"]) == (preview["mine"], preview["shares"])
    # rest: 10000 - 1800 - 2250 = 5950, two ways: 2975
    assert sorted((x["template"], x["amount"]["minor"]) for x in me.get("/transactions")) == [
        ("lend", 1800),
        ("lend", 2975),
        ("spend", 5225),
    ]


@pytest.mark.parametrize("case", ["two rests", "nothing left", "nobody", "too many"])
def test_refused_parts_write_nothing(me: Caller, case: str) -> None:
    card, t, a, food = _setup(me)
    friend = [{"counterparty_id": t, "units": 1}]
    rest = {"amount_minor": None, "my_units": 1, "units": friend}
    items = {
        "two rests": [rest, rest],
        "nothing left": [rest, {"amount_minor": 10000, "my_units": 1, "units": []}],
        "nobody": [rest, {"amount_minor": 100, "my_units": 0, "units": []}],
        "too many": [{"amount_minor": 1, "my_units": 0, "units": friend}] * 21,
    }[case]

    r = me.post_raw("/transactions/split", **_body(me, card, t, a, food, items=items))

    assert r.status_code == 422, r.text
    assert me.get("/transactions") == []
