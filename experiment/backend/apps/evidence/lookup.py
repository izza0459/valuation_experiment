"""Property lookup: the "Fetch data" button on New instruction.

Same connector style as CLAUDE.md section 6: one internal shape (`LookupHit`),
and each source (Property Monitor, Bayut) is a client registered in `REGISTRY`.
The uploaded document is never read here or anywhere else on our server; a
lookup is made only from the identifiers the person typed.

No client exists yet, so `REGISTRY` is empty and `available()` is false: the
endpoint answers "not connected" and the button stays disabled.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Protocol

from django.conf import settings

from apps.jobs.field_config import get_tab

logger = logging.getLogger(__name__)

SOURCES = {"property_monitor": "Property Monitor", "bayut": "Bayut"}

# What a source may fill, and the tab each field belongs to (for its label).
LOOKUP_FIELDS: dict[str, str] = {
    "unit_number": "address",
    "building_name": "address",
    "community_name": "address",
    "title_deed_no": "address",
    "oqood_no": "address",
    "title_doc_property_no": "address",
    "title_doc_plot_no": "address",
    "title_doc_municipality_no": "address",
    "title_doc_building_no": "address",
    "ownership_name": "address",
    "property_category": "summary",
    "no_of_bedrooms": "summary",
    "bua_sqm": "valuation",
    "plot_area_sqm": "valuation",
    "developer": "location",
}

NOT_CONNECTED = "Property Monitor and Bayut aren't connected yet."
NOT_ENOUGH = "Enter the title deed or Oqood number, or the unit, building and community."
NOTHING_FOUND = "Nothing found in Property Monitor or Bayut for these details."

_MAX_LEN = 255


@dataclass
class LookupQuery:
    """The identifiers a lookup is made from."""

    doc_type: str = ""
    title_deed_no: str = ""
    oqood_no: str = ""
    title_doc_property_no: str = ""
    title_doc_plot_no: str = ""
    title_doc_municipality_no: str = ""
    title_doc_building_no: str = ""
    unit_number: str = ""
    building_name: str = ""
    community_name: str = ""

    @classmethod
    def from_dict(cls, data) -> LookupQuery:
        """Strings only, trimmed, at most 255 characters; unknown keys ignored."""
        if not isinstance(data, dict):
            return cls()
        known = cls.__dataclass_fields__
        return cls(**{k: v.strip()[:_MAX_LEN] for k, v in data.items() if k in known and isinstance(v, str)})

    def kind(self) -> str | None:
        """"title" (a deed or Oqood number, or Property No. + Plot No.),
        "address" (unit + building + community), or None: not enough."""
        if self.title_deed_no or self.oqood_no or (self.title_doc_property_no and self.title_doc_plot_no):
            return "title"
        if self.unit_number and self.building_name and self.community_name:
            return "address"
        return None

    def as_dict(self) -> dict:
        return asdict(self)


@dataclass
class LookupHit:
    source: str  # "property_monitor" or "bayut"
    source_ref: str  # the source's own id for what it matched
    pulled_at: datetime
    fields: dict  # keys from LOOKUP_FIELDS


class Provider(Protocol):
    source: str

    def lookup(self, query: LookupQuery) -> LookupHit | None: ...


# The clients, by source name. Empty today.
# TODO(PM API): REGISTRY["property_monitor"] = PropertyMonitorClient: look up by title deed /
#   Oqood / property + plot numbers; map its master data to LOOKUP_FIELDS; source_ref = PM's id.
#   The client reads its own env vars (no keys in code).
# TODO(Bayut API): REGISTRY["bayut"] = BayutClient: look up by unit + building + community.
REGISTRY: dict[str, Callable[[], Provider]] = {}

_warned: set[str] = set()


def active_providers() -> list[Provider]:
    """The configured sources that have a client, in setting order."""
    providers = []
    for name in settings.PROPERTY_LOOKUP_PROVIDERS:
        factory = REGISTRY.get(name)
        if factory is None:
            if name not in _warned:
                _warned.add(name)
                logger.warning("PROPERTY_LOOKUP_PROVIDERS names %r but no client is registered for it.", name)
            continue
        providers.append(factory())
    return providers


def available() -> bool:
    return bool(active_providers())


def _label(source: str) -> str:
    return SOURCES.get(source, source)


def run_lookup(query: LookupQuery) -> dict:
    providers = active_providers()
    if not providers:
        return {"connected": False, "matched": False, "sources": [], "fields": [], "message": NOT_CONNECTED}

    sources: list[dict] = []
    found: dict[str, tuple[LookupHit, object]] = {}
    for provider in providers:
        try:
            hit = provider.lookup(query)
        except Exception:  # a source being down must never break the form
            logger.exception("Property lookup failed for %s.", getattr(provider, "source", provider))
            continue
        if hit is None:
            continue
        used = False
        for key, value in (hit.fields or {}).items():
            if key not in LOOKUP_FIELDS or key in found:
                continue
            if value is None or value == "" or value == []:
                continue
            if key == "ownership_name" and isinstance(value, list):
                value = [str(v) for v in value]
            else:
                value = str(value)
            found[key] = (hit, value)
            used = True
        if used:
            sources.append({
                "source": hit.source, "source_label": _label(hit.source), "source_ref": hit.source_ref,
                "pulled_at": hit.pulled_at.isoformat(),
            })

    labels: dict[str, dict] = {}
    rows = []
    for key, (hit, value) in found.items():
        tab = LOOKUP_FIELDS[key]
        if tab not in labels:
            labels[tab] = {f["key"]: f["label"] for f in get_tab(tab)["fields"]}
        rows.append({
            "key": key, "tab": tab, "label": labels[tab].get(key, key), "value": value,
            "source": hit.source, "source_label": _label(hit.source), "source_ref": hit.source_ref,
        })
    return {
        "connected": True, "matched": bool(rows), "sources": sources, "fields": rows,
        "message": "" if rows else NOTHING_FOUND,
    }
