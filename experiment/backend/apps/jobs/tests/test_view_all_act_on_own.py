"""Valuers, ops and peer reviewers open every lead, but only the people
assigned to a lead can work on it."""
import pytest

from apps.accounts.models import Role
from apps.jobs.models import Job
from apps.jobs.tests.test_jobs_list import ids, listing, make_job
from apps.jobs.tests.test_tabs import bank, client_for, make_user

pytestmark = pytest.mark.django_db

__all__ = ["bank"]


@pytest.mark.parametrize("role", [Role.VALUER, Role.OPS, Role.PEER_REVIEWER])
def test_sees_every_lead_but_works_only_on_their_own(bank, role):
    dan, pat = make_user("dan", [Role.VALUER]), make_user("pat", [Role.PEER_REVIEWER])
    other = make_job(bank, dan, pat)
    viewer = make_user("viewer", [role])
    assert other.pk in ids(listing(viewer))
    client = client_for(viewer)
    body = client.get(f"/api/jobs/{other.pk}/").json()
    assert not any(tab["can_edit"] for tab in body["tabs"].values())
    # Writes are refused even where a tab check might not apply.
    res = client.post(f"/api/jobs/{other.pk}/lost/", {"reason": "x"}, format="json")
    assert res.status_code == 403
    assert client.post(f"/api/jobs/{other.pk}/photos/reorder/", {"ids": []}, format="json").status_code == 403


def test_inspectors_still_see_only_their_own(bank):
    dan, pat = make_user("dan", [Role.VALUER]), make_user("pat", [Role.PEER_REVIEWER])
    make_job(bank, dan, pat)
    ines = make_user("ines", [Role.INSPECTOR])
    assert ids(listing(ines)) == []


def test_assigned_valuer_can_work(bank):
    dan, pat = make_user("dan", [Role.VALUER]), make_user("pat", [Role.PEER_REVIEWER])
    job = make_job(bank, dan, pat)
    Job.objects.filter(pk=job.pk).update(status="valuation_in_progress")
    body = client_for(dan).get(f"/api/jobs/{job.pk}/").json()
    assert any(tab["can_edit"] for tab in body["tabs"].values())
