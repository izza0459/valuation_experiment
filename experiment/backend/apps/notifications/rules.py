"""Who is told what (agreed 2 Dec 2026):

- Inspection booked or moved: the valuer and the inspector.
- Inspection completed: the valuer.
- Sent for review: the peer reviewer.
- Returned by the reviewer (or reopened after sign-off): the valuer.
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
