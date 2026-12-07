"""In-app notifications: the bell and the inbox.

A notification is written when something on a lead needs someone else to
know or act: a lead handed to them, sent to them for review, returned to
them, an inspection booked or done. `rules.py` decides who gets which; the
text is composed by the web app from these fields, so wording can change
without touching stored rows."""

from django.conf import settings
from django.db import models


class Notification(models.Model):
    ASSIGNED = "assigned"
    REVIEW = "review"
    RETURNED = "returned"
    SCHEDULED = "scheduled"
    INSPECTED = "inspected"
    REVIEWER_CHANGED = "reviewer_changed"
    KIND_CHOICES = [
        (ASSIGNED, "Assigned to you"),
        (REVIEW, "Sent to you for review"),
        (RETURNED, "Returned to you"),
        (SCHEDULED, "Inspection booked or moved"),
        (INSPECTED, "Inspection completed"),
        (REVIEWER_CHANGED, "Peer reviewer changed fields"),
    ]
    # Waiting on the recipient: shown under "Needs action".
    ACTION_KINDS = {REVIEW, RETURNED}

    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications")
    job = models.ForeignKey("jobs.Job", on_delete=models.CASCADE, related_name="notifications")
    kind = models.CharField(max_length=20, choices=KIND_CHOICES)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    # What the actor wrote (a return's reason), and kind-specific details:
    # {"role": "valuer"} for an assignment, {"booked_for": iso, "rescheduled": bool},
    # {"fields": [label, ...]} for the peer reviewer's changes.
    comments = models.TextField(blank=True)
    extra = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["recipient", "read_at"])]

    def __str__(self):
        return f"{self.kind} -> {self.recipient_id} (job {self.job_id})"
