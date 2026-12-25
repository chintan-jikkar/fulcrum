"""Category management (§3.4, D-080).

Categories are labels kept outside the chart of accounts, so renaming or moving one never
touches a posting. Rules:
- a name is unique per user and kind, ignoring case;
- the kind is fixed once made (transactions on it were checked against it, I8);
- one level of nesting: a parent is a top-level category of the same kind, not archived, and a
  category with subcategories cannot itself become one;
- icon is one of ICONS, color is #rrggbb (stored lower-case), or either is unset;
- merging moves everything filed under one category to another and archives the first;
- archiving only stops new use (I8); history keeps the label. Archiving a parent archives its
  subcategories, and a subcategory comes back only while its parent is active.
"""

import re
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.models.ledger import (
    Budget,
    Category,
    CategoryKind,
    RecurringRule,
    StatementRow,
    Transaction,
    WageProfile,
)
from app.services.ledger import NotFound, RuleViolation, lock_user

_UNSET = object()  # "not given", as opposed to None ("move to the top", or clear)

# Plain keys; each client maps them to its own drawings.
ICONS = frozenset(
    {
        "bag", "bank", "beauty", "bike", "book", "bus", "cafe", "car", "cart", "clothes",
        "drink", "education", "food", "fuel", "fun", "gift", "gym", "health", "home", "money",
        "music", "other", "pet", "phone", "plane", "repair", "subscription", "train",
        "utilities", "work",
    }
)  # fmt: skip


def _check_looks(icon: object, color: object) -> str | None:
    """Refuses an unknown icon or a bad color; returns the color as stored."""
    if icon is not None and icon is not _UNSET and icon not in ICONS:
        raise RuleViolation("category", f"icon is not one from the list: {icon!r}")
    if color is None or color is _UNSET:
        return None
    if not (isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color)):
        raise RuleViolation("category", f"color must be #rrggbb, got {color!r}")
    return color.lower()


def get(session: Session, user_id: uuid.UUID, category_id: uuid.UUID) -> Category:
    """The user's category, locked for the change. Another user's is NotFound (§7)."""
    cat = session.scalars(
        select(Category)
        .where(Category.id == category_id, Category.user_id == user_id)
        .with_for_update()
    ).one_or_none()
    if cat is None:
        raise NotFound(f"category {category_id}")
    return cat


def _children(session: Session, user_id: uuid.UUID, cat: Category) -> list[Category]:
    q = select(Category).where(Category.user_id == user_id, Category.parent_id == cat.id)
    return list(session.scalars(q))


def _check_name(
    session: Session,
    user_id: uuid.UUID,
    name: str,
    kind: CategoryKind,
    skip: uuid.UUID | None = None,  # the category being renamed, which may keep its own name
) -> str:
    name = name.strip()
    if not name:
        raise RuleViolation("category", "give it a name")
    clash = session.scalars(
        select(Category.id).where(
            Category.user_id == user_id,
            Category.kind == kind,
            func.lower(Category.name) == func.lower(name),  # both folded by the database
            Category.id.is_distinct_from(skip),  # true for every row when skip is None
        )
    ).first()
    if clash is not None:
        label = "a spending" if kind is CategoryKind.expense else "an income"
        raise RuleViolation("category", f"{name} already exists as {label} category")
    return name


def _check_parent(
    session: Session, user_id: uuid.UUID, parent_id: uuid.UUID, kind: CategoryKind
) -> Category:
    parent = get(session, user_id, parent_id)
    if parent.kind is not kind:
        other = "a spending" if parent.kind is CategoryKind.expense else "an income"
        raise RuleViolation("category", f"{parent.name} is {other} category")
    if parent.parent_id is not None:
        raise RuleViolation("category", f"{parent.name} is already a subcategory; one level only")
    if parent.is_archived:
        raise RuleViolation("category", f"{parent.name} is archived")
    return parent


def create(
    session: Session,
    user_id: uuid.UUID,
    *,
    name: str,
    kind: CategoryKind,
    parent_id: uuid.UUID | None = None,
    icon: str | None = None,
    color: str | None = None,
) -> Category:
    kind = CategoryKind(kind)
    color = _check_looks(icon, color)
    # No index keeps names unique, so creates run one at a time; also before the parent's row.
    lock_user(session, user_id)
    name = _check_name(session, user_id, name, kind)
    if parent_id is not None:
        _check_parent(session, user_id, parent_id, kind)
    cat = Category(
        user_id=user_id, name=name, kind=kind, parent_id=parent_id, icon=icon, color=color
    )
    session.add(cat)
    session.flush()
    return cat


def edit(
    session: Session,
    user_id: uuid.UUID,
    category_id: uuid.UUID,
    *,
    name: str | None = None,
    parent_id: uuid.UUID | None | object = _UNSET,
    kind: CategoryKind | None = None,
    icon: str | None | object = _UNSET,
    color: str | None | object = _UNSET,
) -> Category:
    """Rename, move under a parent (`parent_id`) or back to the top (`parent_id=None`), or set
    or clear (None) the icon and color."""
    lock_user(session, user_id)
    cat = get(session, user_id, category_id)
    if kind is not None and CategoryKind(kind) is not cat.kind:
        raise RuleViolation("category", "a category's kind cannot change; make a new one")
    lower = _check_looks(icon, color)
    if icon is not _UNSET:
        cat.icon = icon  # type: ignore[assignment]  # checked above
    if color is not _UNSET:
        cat.color = lower
    if name is not None:
        cat.name = _check_name(session, user_id, name, cat.kind, skip=cat.id)
    if parent_id is not _UNSET and parent_id is not None:
        assert isinstance(parent_id, uuid.UUID)
        if parent_id == cat.id:
            raise RuleViolation("category", "a category cannot be its own parent")
        if _children(session, user_id, cat):
            raise RuleViolation("category", f"{cat.name} has subcategories; one level only")
        _check_parent(session, user_id, parent_id, cat.kind)
    if parent_id is not _UNSET:
        cat.parent_id = parent_id  # type: ignore[assignment]  # checked above
    session.flush()
    return cat


def set_archived(
    session: Session, user_id: uuid.UUID, category_id: uuid.UUID, archived: bool
) -> Category:
    lock_user(session, user_id)
    cat = get(session, user_id, category_id)
    if archived:
        for child in _children(session, user_id, cat):
            child.is_archived = True
    elif cat.parent_id is not None and get(session, user_id, cat.parent_id).is_archived:
        raise RuleViolation("category", "bring its parent back first")
    cat.is_archived = archived
    session.flush()
    return cat


def merge(
    session: Session, user_id: uuid.UUID, category_id: uuid.UUID, into_id: uuid.UUID
) -> Category:
    """Move everything filed under `category_id` (transactions, voided ones and refunds
    included, recurring rules, wage profiles, staged statement rows, subcategories, a budget) to
    `into_id`, then archive it. Only labels move, so no balance or total changes. Returns the
    target."""
    lock_user(session, user_id)
    # The rows that are locked before their category elsewhere (refund, set_category, confirming
    # a rule or a payday) are locked in that order here too, so neither side deadlocks.
    for model in (RecurringRule, WageProfile, Transaction):
        session.execute(
            select(model.id)
            .where(model.user_id == user_id, model.category_id == category_id)
            .order_by(model.id)
            .with_for_update()
        )
    cats = {i: get(session, user_id, i) for i in sorted({category_id, into_id})}
    source, into = cats[category_id], cats[into_id]
    if source is into:
        raise RuleViolation("category", "pick a different category to merge into")
    if source.kind is not into.kind:
        raise RuleViolation("category", "spending and income categories cannot be merged")
    if into.is_archived:
        raise RuleViolation("category", f"{into.name} is archived")
    children = _children(session, user_id, source)
    if children and into.parent_id is not None:
        raise RuleViolation(
            "category", f"{source.name} has subcategories; merge into a top-level category"
        )
    q = select(Budget).where(Budget.user_id == user_id, Budget.category_id.in_(list(cats)))
    budgets = {b.category_id: b for b in session.scalars(q.with_for_update())}
    if len(budgets) == 2:
        raise RuleViolation("category", "both have a budget; delete one first")
    if source.id in budgets:
        budgets[source.id].category_id = into.id
    for filed in (Transaction, RecurringRule, WageProfile, StatementRow):
        session.execute(
            update(filed)
            .where(filed.user_id == user_id, filed.category_id == source.id)
            .values(category_id=into.id)
        )
    for child in children:
        child.parent_id = into.id
    source.is_archived = True
    session.flush()
    return into
