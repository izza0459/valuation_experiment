"""Staging keeps only the newest few jobs (settings.STAGING_MAX_JOBS).

Staging shares the live Postgres server (in its own small database), so it
must stay small: when a new job takes it over the cap, the oldest jobs are
removed for good, with their photos, documents and PDFs. Staging only: with
STAGING_MAX_JOBS at 0 (live, and the default) nothing here runs, and live
keeps its soft deletes and 5-year retention.
"""

import logging

from django.conf import settings
from django.core.files.storage import default_storage
from django.db import transaction

logger = logging.getLogger(__name__)


def trim_to_cap() -> list[str]:
    """Removes the oldest jobs beyond the cap; returns their references."""
    cap = settings.STAGING_MAX_JOBS
    if cap <= 0:
        return []
    from apps.audit.models import AuditLog
    from apps.media_files.models import Document, Photo
    from apps.register.models import ValuationRegisterEntry
    from apps.reports.models import ReportDelivery, ReportVersion

    from .models import Job, Property

    ids = list(Job.all_objects.order_by("-created_at", "-pk").values_list("pk", flat=True))
    old = ids[cap:]
    if not old:
        return []
    jobs = Job.all_objects.filter(pk__in=old)
    refs = list(jobs.values_list("bayut_internal_reference_no", flat=True))
    keys = []
    for model in (Photo, Document):
        for key, thumb in model.all_objects.filter(job_id__in=old).values_list("s3_key", "thumb_key"):
            keys += [k for k in (key, thumb) if k]
    keys += [k for k in ReportVersion.all_objects.filter(job_id__in=old).values_list("pdf_s3_key", flat=True) if k]
    property_ids = set(jobs.values_list("property_id", flat=True))

    with transaction.atomic():
        # What would otherwise stop the delete (kept on live as records).
        Job.all_objects.filter(parent_job_id__in=old).exclude(pk__in=old).update(parent_job=None)
        ValuationRegisterEntry.all_objects.filter(job_id__in=old).hard_delete()
        ReportDelivery.objects.filter(job_id__in=old).delete()
        AuditLog.objects.filter(job_id__in=old).delete()
        jobs.update(parent_job=None)
        jobs.hard_delete()
        Property.all_objects.filter(pk__in=property_ids, jobs__isnull=True).hard_delete()

    def remove_files():
        for key in keys:
            try:
                default_storage.delete(key)
            except Exception:  # a missing file is fine; staging only
                logger.warning("staging trim: couldn't delete %s", key)

    transaction.on_commit(remove_files)
    logger.info("staging: removed the oldest jobs %s (cap %s)", ", ".join(refs), cap)
    return refs
