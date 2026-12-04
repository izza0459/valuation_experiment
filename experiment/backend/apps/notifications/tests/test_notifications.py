"""Who is told what, and the inbox API (apps/notifications/rules.py)."""
import datetime

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.audit.middleware import acting_as
from apps.jobs.models import Job, JobTransition, SchedulingData
from apps.jobs.tests.test_transitions import dan, fill_everything, get_to, job, make_user, move, pat
from apps.jobs.workflow import JobStatus as S
from apps.notifications.models import Notification as N

pytestmark = pytest.mark.django_db

__all__ = ["dan", "job", "pat"]


def session_for(user):
    """A signed-in session, so the request's user is known to the hooks."""
    client = APIClient()
    client.force_login(user)
    return client


def kinds(user):
    return list(N.objects.filter(recipient=user).values_list("kind", flat=True))


@pytest.fixture
def ins():
    return make_user("omar", ["inspector"])


@pytest.fixture
def team_job(job, ins):
    Job.objects.filter(pk=job.pk).update(inspected_by=ins)
    job.refresh_from_db()
    N.objects.all().delete()  # leave out the "added to a lead" ones from creating it
    return job


def log(job, frm, to, by, comments=""):
    with acting_as(by):
        job.transition_to(to, comments=comments)
        JobTransition.objects.create(job=job, from_status=frm, to_status=to, by=by, comments=comments)


class TestWhoIsTold:
    def test_inspection_booked_tells_the_valuer_and_inspector(self, team_job, dan, ins):
        get_to(team_job, S.SETUP)
        booked = timezone.now() + datetime.timedelta(days=2)
        SchedulingData.objects.update_or_create(job=team_job, defaults={"inspection_booked_at": booked})
        N.objects.all().delete()
        team_job.status = S.SETUP
        log(team_job, S.SETUP, S.INSPECTION_SCHEDULED, by=None)
        assert kinds(dan) == ["scheduled"] and kinds(ins) == ["scheduled"]
        assert N.objects.filter(recipient=ins).first().extra["booked_for"] is not None

    def test_moving_the_booking_tells_them_again(self, team_job, dan, ins):
        get_to(team_job, S.INSPECTION_SCHEDULED)
        sched, _ = SchedulingData.objects.update_or_create(
            job=team_job, defaults={"inspection_booked_at": timezone.now()})
        N.objects.all().delete()
        sched.inspection_booked_at = timezone.now() + datetime.timedelta(days=1)
        with acting_as(ins):
            sched.save()
        assert kinds(dan) == ["scheduled"] and kinds(ins) == []  # the inspector moved it themselves
        assert N.objects.get(recipient=dan).extra["rescheduled"] is True

    def test_inspection_done_tells_the_valuer_only(self, team_job, dan, ins):
        get_to(team_job, S.INSPECTION_SCHEDULED)
        log(team_job, S.INSPECTION_SCHEDULED, S.INSPECTED, by=ins)
        assert kinds(dan) == ["inspected"] and kinds(ins) == []

    def test_review_and_return(self, job, dan, pat):
        fill_everything(job)
        get_to(job, S.VALUATION_IN_PROGRESS)
        N.objects.all().delete()
        assert move(session_for(dan), job, S.PEER_REVIEW).status_code == 200
        assert kinds(pat) == ["review"] and kinds(dan) == []
        assert move(session_for(pat), job, S.VALUATION_IN_PROGRESS, "Check the BUA source.").status_code == 200
        back = N.objects.get(recipient=dan)
        assert back.kind == "returned" and back.comments == "Check the BUA source." and back.actor == pat

    def test_nobody_is_told_about_their_own_move(self, job, dan):
        """Dan is valuer and inspector here: marking it inspected tells no one."""
        get_to(job, S.INSPECTION_SCHEDULED)
        N.objects.all().delete()
        log(job, S.INSPECTION_SCHEDULED, S.INSPECTED, by=dan)
        assert not N.objects.exists()


class TestAssignments:
    def test_reassigning_tells_the_new_person(self, job, dan):
        sam = make_user("sam", ["valuer"])
        N.objects.all().delete()
        res = session_for(dan).post(f"/api/jobs/{job.pk}/assign/", {"role": "valuer", "person": sam.pk}, format="json")
        assert res.status_code == 200, res.json()
        n = N.objects.get(recipient=sam)
        assert n.kind == "assigned" and n.extra == {"role": "valuer"} and n.actor == dan
        assert not N.objects.exclude(recipient=sam).exists()

    def test_a_new_lead_tells_its_team(self, dan, pat):
        assert kinds(pat) == []
        from apps.banks.models import Bank
        from apps.jobs.models import Property

        with acting_as(dan):
            Job.objects.create(bank=Bank.objects.create(name="B"), property=Property.objects.create(),
                               valuer=dan, peer_reviewer=pat)
        assert kinds(pat) == ["assigned"] and kinds(dan) == []

    def test_saving_without_a_change_tells_no_one(self, job):
        N.objects.all().delete()
        job.save()
        assert not N.objects.exists()


class TestInbox:
    def test_list_filters_and_marking_read(self, job, dan, pat):
        fill_everything(job)
        get_to(job, S.VALUATION_IN_PROGRESS)
        N.objects.all().delete()
        move(session_for(dan), job, S.PEER_REVIEW)
        client = session_for(pat)
        data = client.get("/api/notifications/").json()
        assert data["unread"] == 1 and data["action_unread"] == 1 and data["unread_by_kind"]["review"] == 1
        row = data["results"][0]
        assert row["kind"] == "review" and row["actor"] == "Dan" and row["job"]["id"] == job.pk
        assert client.get("/api/notifications/?kind=scheduled").json()["results"] == []
        assert len(client.get("/api/notifications/?q=marina").json()["results"]) == 1
        assert client.post("/api/notifications/read/", {"job": job.pk}, format="json").json()["marked"] == 1
        assert client.get("/api/notifications/?show=unread").json()["results"] == []

    def test_only_your_own(self, job, dan, pat):
        fill_everything(job)
        get_to(job, S.VALUATION_IN_PROGRESS)
        N.objects.all().delete()
        move(session_for(dan), job, S.PEER_REVIEW)
        assert session_for(dan).get("/api/notifications/").json()["results"] == []
        mine = N.objects.get(recipient=pat)
        session_for(dan).post("/api/notifications/read/", {"ids": [mine.pk]}, format="json")
        mine.refresh_from_db()
        assert mine.read_at is None
