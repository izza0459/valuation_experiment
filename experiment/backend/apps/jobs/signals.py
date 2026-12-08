from django.db.models.signals import post_save
from django.dispatch import receiver

from .models import ChecklistData, InspectionData, Job, LocationData, SchedulingData, SummaryData, ValuationData

TAB_DATA_MODELS = [SchedulingData, ChecklistData, SummaryData, InspectionData, LocationData, ValuationData]


@receiver(post_save, sender=Job)
def create_tab_data(sender, instance, created, **kwargs):
    """A job's 9 tabs are filled progressively by different roles over the
    job lifecycle (CLAUDE.md §3), so the one-to-one tab rows must exist
    from creation rather than being lazily created on first edit."""
    if not created or kwargs.get("raw"):
        return  # a fixture load (raw) brings its own tab rows
    for model in TAB_DATA_MODELS:
        model.objects.get_or_create(job=instance)


@receiver(post_save, sender=Job)
def keep_staging_small(sender, instance, created, **kwargs):
    """Staging only (STAGING_MAX_JOBS): a new job pushes out the oldest
    beyond the cap, once the request that made it has committed."""
    from django.conf import settings

    if not created or kwargs.get("raw") or settings.STAGING_MAX_JOBS <= 0:
        return
    from django.db import transaction

    from .staging import trim_to_cap

    transaction.on_commit(trim_to_cap)
