"""Who is told what (agreed 2 Dec 2026):

- Inspection booked or moved: the valuer and the inspector.
- Inspection completed: the valuer.
- Sent for review: the peer reviewer.
- Returned by the reviewer (or reopened after sign-off): the valuer.
- The peer reviewer changed fields during review: the valuer, for their
  information (one unread notification per lead gathers the fields).
- A lead handed to someone as admin, inspector, valuer or peer reviewer:
  that person.

Nobody is told about their own action.
"""

from apps.jobs.workflow import JobStatus

from .models import Notification

# Role field on Job -> the role named in the notification.
ROLE_FIELDS = {
    "admin_user": "admin",
    "inspected_by": "inspector",
    "valuer": "valuer",
    "peer_reviewer": "peer_reviewer",
}


def _send(job, kind, recipient_ids, actor=None, comments="", extra=None):
    actor_id = getattr(actor, "pk", None)
    seen = set()
    rows = []
    for rid in recipient_ids:
        if not rid or rid == actor_id or rid in seen:
            continue
        seen.add(rid)
        rows.append(Notification(recipient_id=rid, job=job, kind=kind, actor=actor if actor_id else None,
                                 comments=comments, extra=extra or {}))
    Notification.objects.bulk_create(rows)


def _booked(job) -> dict:
    booked = job.inspection_booked_at
    return {"booked_for": booked.isoformat() if booked else None}


def on_transition(transition) -> None:
    job, to, frm, actor = transition.job, transition.to_status, transition.from_status, transition.by
    if to == JobStatus.INSPECTION_SCHEDULED and frm != JobStatus.ISSUED:
        _send(job, Notification.SCHEDULED, [job.valuer_id, job.inspected_by_id], actor, extra=_booked(job))
    elif to == JobStatus.INSPECTED:
        _send(job, Notification.INSPECTED, [job.valuer_id], actor)
    elif to == JobStatus.PEER_REVIEW:
        _send(job, Notification.REVIEW, [job.peer_reviewer_id], actor)
    elif to == JobStatus.VALUATION_IN_PROGRESS and frm in (JobStatus.PEER_REVIEW, JobStatus.APPROVED_SIGNED):
        _send(job, Notification.RETURNED, [job.valuer_id], actor, comments=transition.comments,
              extra={"reopened": frm == JobStatus.APPROVED_SIGNED})


def on_roles_changed(job, before: dict, actor) -> None:
    for field, role in ROLE_FIELDS.items():
        now = getattr(job, f"{field}_id")
        if now and now != before.get(field):
            _send(job, Notification.ASSIGNED, [now], actor, extra={"role": role})


def on_rebooked(job, actor) -> None:
    """The booked time moved after the inspection was scheduled."""
    _send(job, Notification.SCHEDULED, [job.valuer_id, job.inspected_by_id], actor,
          extra={**_booked(job), "rescheduled": True})


def on_reviewer_changed(job, actor, label: str) -> None:
    """The peer reviewer saved a change during review. The valuer is told; an
    unread notice about this lead is updated rather than repeated."""
    for rid in {job.valuer_id, job.registered_valuer_id} - {None, getattr(actor, "pk", None)}:
        unread = (Notification.objects.filter(recipient_id=rid, job=job, kind=Notification.REVIEWER_CHANGED,
                                              read_at__isnull=True).order_by("-created_at").first())
        if unread:
            fields = list(unread.extra.get("fields") or [])
            if label not in fields:
                fields.append(label)
            unread.extra = {**unread.extra, "fields": fields}
            unread.save(update_fields=["extra"])
        else:
            _send(job, Notification.REVIEWER_CHANGED, [rid], actor, extra={"fields": [label]})
