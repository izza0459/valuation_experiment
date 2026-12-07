"""Hiding leads (test leads): out of the lists, counts and dashboard, never
deleted, admin only, audit-logged, and unhidden the same way."""
import pytest

from apps.audit.models import AuditLog
from apps.jobs.models import Job
from apps.jobs.tests.test_jobs_list import boss, dan, ids, listing, make_job, pat
from apps.jobs.tests.test_tabs import bank, client_for
from apps.jobs.workflow import JobStatus as S

pytestmark = pytest.mark.django_db

__all__ = ["bank", "boss", "dan", "pat"]


def hide(user, job_ids, hidden=True):
    return client_for(user).post("/api/jobs/hide/", {"ids": job_ids, "hidden": hidden}, format="json")


def test_hidden_leads_leave_the_list_and_counts(bank, boss, dan, pat):
    real, test = make_job(bank, dan, pat), make_job(bank, dan, pat)
    res = hide(boss, [test.pk])
    assert res.status_code == 200 and res.json()["updated"] == 1

    assert ids(listing(boss)) == [real.pk]
    assert ids(listing(dan)) == [real.pk]
    assert ids(listing(boss, view="hidden")) == [test.pk]
    counts = client_for(boss).get("/api/jobs/counts/").json()["views"]
    assert counts["all"] == 1
    # Still there, and still opens by its link.
    assert Job.objects.filter(pk=test.pk).exists()
    assert client_for(boss).get(f"/api/jobs/{test.pk}/").json()["hidden"] is True


def test_only_admins_hide_or_see_hidden(bank, boss, dan, pat):
    job = make_job(bank, dan, pat)
    assert hide(dan, [job.pk]).status_code == 403
    hide(boss, [job.pk])
    assert ids(listing(dan, view="hidden")) == []


def test_unhide_and_audit(bank, boss, dan, pat):
    job = make_job(bank, dan, pat)
    hide(boss, [job.pk])
    job.refresh_from_db()
    assert job.hidden and job.hidden_by == boss and job.hidden_at
    assert hide(boss, [job.pk], hidden=False).json()["updated"] == 1
    job.refresh_from_db()
    assert not job.hidden and job.hidden_by is None
    assert ids(listing(boss)) == [job.pk]
    logs = AuditLog.objects.filter(job_id=job.pk, field_name="hidden").order_by("id")
    assert [(log.new_value, log.changed_by_id) for log in logs] == [("True", boss.pk), ("False", boss.pk)]


def test_issued_and_lost_leads_can_be_hidden(bank, boss, dan, pat):
    issued = make_job(bank, dan, pat, status=S.ISSUED)
    Job.objects.filter(pk=issued.pk).update(is_locked=True)
    lost = make_job(bank, dan, pat, status=S.LOST)
    assert hide(boss, [issued.pk, lost.pk]).json()["updated"] == 2
    assert ids(listing(boss, view="lost")) == []
    assert sorted(ids(listing(boss, view="hidden"))) == sorted([issued.pk, lost.pk])


def test_dashboard_and_kpis_leave_hidden_out(bank, boss, dan, pat):
    make_job(bank, dan, pat)
    test = make_job(bank, dan, pat)
    before = client_for(boss).get("/api/jobs/kpis/").json()["in_progress"]
    hide(boss, [test.pk])
    assert client_for(boss).get("/api/jobs/kpis/").json()["in_progress"] == before - 1
    assert client_for(boss).get("/api/dashboard/").status_code == 200


def test_bad_requests(boss):
    assert client_for(boss).post("/api/jobs/hide/", {"ids": "1", "hidden": True}, format="json").status_code == 400
    assert client_for(boss).post("/api/jobs/hide/", {"ids": [1], "hidden": "yes"}, format="json").status_code == 400
