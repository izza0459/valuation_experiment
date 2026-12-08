"""Staging keeps only the newest STAGING_MAX_JOBS jobs; live keeps everything."""
import pytest
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage

from apps.jobs.models import Job, Property
from apps.jobs.tests.test_jobs_list import dan, make_job, pat
from apps.jobs.tests.test_tabs import bank
from apps.jobs.workflow import JobStatus as S
from apps.media_files.models import Photo

pytestmark = pytest.mark.django_db

__all__ = ["bank", "dan", "pat"]


def test_live_keeps_every_job(bank, dan, pat, settings, django_capture_on_commit_callbacks):
    settings.STAGING_MAX_JOBS = 0
    with django_capture_on_commit_callbacks(execute=True):
        for _ in range(4):
            make_job(bank, dan, pat)
    assert Job.all_objects.count() == 4


def test_staging_drops_the_oldest_with_its_files(bank, dan, pat, settings, django_capture_on_commit_callbacks):
    settings.STAGING_MAX_JOBS = 2
    with django_capture_on_commit_callbacks(execute=True):
        oldest = make_job(bank, dan, pat, building="Oldest")
    key = default_storage.save(f"jobs/{oldest.pk}/photo.jpg", ContentFile(b"x"))
    Photo.objects.create(job=oldest, s3_key=key, original_name="photo.jpg")
    # An issued job and a reissue of it don't stop the trim.
    Job.all_objects.filter(pk=oldest.pk).update(status=S.ISSUED, is_locked=True)
    with django_capture_on_commit_callbacks(execute=True):
        reissue = make_job(bank, dan, pat)
        Job.all_objects.filter(pk=reissue.pk).update(parent_job=oldest)
        newest = make_job(bank, dan, pat)

    assert sorted(Job.all_objects.values_list("pk", flat=True)) == sorted([reissue.pk, newest.pk])
    assert not Photo.all_objects.filter(job_id=oldest.pk).exists()
    assert not default_storage.exists(key)
    assert not Property.all_objects.filter(building_name="Oldest").exists()
    assert Job.all_objects.get(pk=reissue.pk).parent_job_id is None
