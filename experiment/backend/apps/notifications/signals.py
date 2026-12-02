"""Hooks that turn lead events into notifications (see rules.py).

Stage moves are caught on JobTransition, which every move writes; role
changes on Job itself, so the Check List, the Reassign button and the admin
all count. Each runs inside the request's transaction: if the change rolls
back, so does its notification."""

from django.db.models.signals import post_save, pre_save
from django.dispatch import receiver

from apps.audit.middleware import get_current_user
from apps.jobs.models import Job, JobTransition, SchedulingData
from apps.jobs.workflow import JobStatus

from . import rules


def _actor():
    user = get_current_user()
    return user if getattr(user, "is_authenticated", False) else None


@receiver(post_save, sender=JobTransition, dispatch_uid="notify_transition")
def transition_saved(sender, instance, created, raw=False, **kwargs):
    if created and not raw:
        rules.on_transition(instance)


@receiver(pre_save, sender=Job, dispatch_uid="notify_roles_before")
def job_before(sender, instance, raw=False, **kwargs):
    if raw:
        return
    fields = list(rules.ROLE_FIELDS)
    row = Job.all_objects.filter(pk=instance.pk).values(*fields).first() if instance.pk else None
    # A new lead counts as everyone being newly assigned, except a revision,
    # which keeps its team from the issued version.
    if row is None and instance.version > 1:
        row = {f: getattr(instance, f"{f}_id") for f in fields}
    instance._notify_roles_before = row or {}


@receiver(post_save, sender=Job, dispatch_uid="notify_roles_after")
def job_after(sender, instance, raw=False, **kwargs):
    before = getattr(instance, "_notify_roles_before", None)
    if raw or before is None:
        return
    del instance._notify_roles_before
    rules.on_roles_changed(instance, before, _actor())


@receiver(pre_save, sender=SchedulingData, dispatch_uid="notify_booking_before")
def booking_before(sender, instance, raw=False, **kwargs):
    if raw or not instance.pk:
        return
    instance._notify_booked_before = (
        SchedulingData.objects.filter(pk=instance.pk).values_list("inspection_booked_at", flat=True).first()
    )


@receiver(post_save, sender=SchedulingData, dispatch_uid="notify_booking_after")
def booking_after(sender, instance, raw=False, **kwargs):
    before = getattr(instance, "_notify_booked_before", None)
    if raw or before is None or instance.inspection_booked_at in (None, before):
        return
    job = instance.job
    if job.status == JobStatus.INSPECTION_SCHEDULED:
        rules.on_rebooked(job, _actor())
