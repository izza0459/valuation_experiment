"""Filling the commentary templates' blanks into the lead's own text.

The report always fills `xxxxx` and `[blanks]` from the lead as it renders
(commentary.fill). This puts the same filled text into the form, so the valuer
sees it where they write: on request ("Fill in from this lead") and on Send
for review, so the review gate lists only what nobody but the valuer can fill.
"""

from apps.jobs.models import Job, JobTabVersion
from apps.jobs.tabs import TabError, patch_tab

from . import commentary
from .context import commentary_facts

# The commentary fields that take a template: (tab, field).
COMMENTARY_FIELDS = {"valuation_commentary": "valuation", "market_commentary": "summary"}
_TAB_ROW = {"valuation": "valuation", "summary": "summary"}


def filled(job, text: str) -> dict:
    """`text` with what the lead can answer filled in, and the blanks left."""
    out = commentary.fill(text or "", commentary_facts(job))
    return {"text": out, "left": commentary.remaining_blanks(out)}


def fill_lead_commentary(job_id: int, user) -> list[str]:
    """Saves the filled commentary on the lead, as `user`, through the normal
    save path (validated, versioned, audited). Returns the fields it changed.
    Quietly does nothing it isn't allowed to do: the gate still reports."""
    job = Job.objects.get(pk=job_id)
    changed = []
    for field_key, tab_key in COMMENTARY_FIELDS.items():
        current = getattr(getattr(job, _TAB_ROW[tab_key]), field_key) or ""
        new = filled(job, current)["text"]
        if not current or new == current:
            continue
        version = JobTabVersion.objects.filter(job=job, tab_key=tab_key).values_list("version", flat=True).first() or 0
        try:
            patch_tab(job.pk, tab_key, user, {field_key: new}, base_version=version)
        except TabError:
            continue
        changed.append(field_key)
        job = Job.objects.get(pk=job_id)
    return changed
