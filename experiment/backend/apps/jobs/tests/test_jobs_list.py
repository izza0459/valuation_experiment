"""The jobs list API: paging, sorting, the stage filter, the open view,
per-view counts and time in stage."""
import datetime

import pytest
from django.utils import timezone

from apps.accounts.models import Role
from apps.jobs.models import Job, JobTransition, Property
from apps.jobs.tests.test_tabs import bank, client_for, make_user
from apps.jobs.workflow import JobStatus as S

pytestmark = pytest.mark.django_db

__all__ = ["bank"]

VIEWS = ["all", "open", "mine", "team", "review", "lost"]


@pytest.fixture
def boss():
    return make_user("boss", roles=[Role.ADMIN], is_superuser=True)


@pytest.fixture
def dan():
    return make_user("dan")


@pytest.fixture
def pat():
    return make_user("pat")


def make_job(bank, valuer, reviewer, status=S.SETUP, days_ago=0, building="Marina Gate 1"):
    job = Job.objects.create(
        bank=bank,
        property=Property.objects.create(building_name=building, community_name="Dubai Marina"),
        valuer=valuer,
        peer_reviewer=reviewer,
        status=status,
        date_time_request_received=timezone.now() - datetime.timedelta(days=days_ago),
    )
    return job


def listing(user, **params):
    res = client_for(user).get("/api/jobs/", params)
    assert res.status_code == 200, res.json()
    return res.json()


def ids(data):
    return [j["id"] for j in data["results"]]


class TestPaging:
    def test_page_two_of_ten(self, bank, boss, dan, pat):
        jobs = [make_job(bank, dan, pat, days_ago=30 - i) for i in range(23)]
        data = listing(boss, page_size=10, page=2, ordering="age")
        assert data["count"] == 23
        assert data["next"] and data["previous"]
        assert ids(data) == [j.pk for j in jobs[10:20]]
        assert all("stage_entered_at" in j for j in data["results"])

    def test_page_size_is_capped(self, bank, boss, dan, pat):
        for _ in range(3):
            make_job(bank, dan, pat)
        assert len(listing(boss, page_size=1000)["results"]) == 3


class TestOrdering:
    def test_age_puts_the_oldest_instruction_first(self, bank, boss, dan, pat):
        newer = make_job(bank, dan, pat, days_ago=1)
        oldest = make_job(bank, dan, pat, days_ago=9)
        middle = make_job(bank, dan, pat, days_ago=4)
        assert ids(listing(boss, ordering="age")) == [oldest.pk, middle.pk, newer.pk]
        assert ids(listing(boss, ordering="-age")) == [newer.pk, middle.pk, oldest.pk]

    def test_by_reference(self, bank, boss, dan, pat):
        jobs = [make_job(bank, dan, pat) for _ in range(3)]
        by_ref = sorted(jobs, key=lambda j: j.bayut_internal_reference_no, reverse=True)
        assert ids(listing(boss, ordering="-ref")) == [j.pk for j in by_ref]

    def test_by_stage(self, bank, boss, dan, pat):
        issued = make_job(bank, dan, pat, status=S.ISSUED)
        review = make_job(bank, dan, pat, status=S.PEER_REVIEW)
        setup = make_job(bank, dan, pat, status=S.SETUP)
        assert ids(listing(boss, ordering="stage")) == [setup.pk, review.pk, issued.pk]

    def test_an_unknown_ordering_is_ignored(self, bank, boss, dan, pat):
        make_job(bank, dan, pat)
        assert listing(boss, ordering="password")["count"] == 1

    def test_the_default_puts_my_reviews_first_for_the_reviewer_only(self, bank, dan, pat):
        issued = make_job(bank, dan, pat, status=S.ISSUED, days_ago=20)
        old = make_job(bank, dan, pat, status=S.VALUATION_IN_PROGRESS, days_ago=10)
        mine_to_review = make_job(bank, dan, pat, status=S.PEER_REVIEW, days_ago=1)
        assert ids(listing(pat)) == [mine_to_review.pk, old.pk, issued.pk]
        # Dan isn't the reviewer: oldest active first, issued last.
        assert ids(listing(dan)) == [old.pk, mine_to_review.pk, issued.pk]


class TestFilters:
    def test_open_has_no_issued_or_lost_job(self, bank, boss, dan, pat):
        active = make_job(bank, dan, pat, status=S.VALUATION_IN_PROGRESS)
        make_job(bank, dan, pat, status=S.ISSUED)
        make_job(bank, dan, pat, status=S.LOST)
        assert ids(listing(boss, view="open")) == [active.pk]
        assert ids(listing(dan, view="open")) == [active.pk]

    def test_stage_valuation(self, bank, boss, dan, pat):
        valuing = make_job(bank, dan, pat, status=S.VALUATION_IN_PROGRESS)
        make_job(bank, dan, pat, status=S.INSPECTED)
        make_job(bank, dan, pat, status=S.PEER_REVIEW)
        assert ids(listing(boss, stage="valuation")) == [valuing.pk]

    def test_stage_inspection_covers_both_statuses(self, bank, boss, dan, pat):
        a = make_job(bank, dan, pat, status=S.INSPECTION_SCHEDULED)
        b = make_job(bank, dan, pat, status=S.INSPECTED)
        make_job(bank, dan, pat, status=S.SETUP)
        assert set(ids(listing(boss, stage="inspection"))) == {a.pk, b.pk}


class TestTimeInStage:
    def test_it_is_the_latest_move_into_the_current_status(self, bank, boss, dan, pat):
        job = make_job(bank, dan, pat, status=S.VALUATION_IN_PROGRESS)
        now = timezone.now()
        first = JobTransition.objects.create(job=job, from_status=S.INSPECTED, to_status=S.VALUATION_IN_PROGRESS)
        JobTransition.objects.create(job=job, from_status=S.VALUATION_IN_PROGRESS, to_status=S.PEER_REVIEW)
        latest = JobTransition.objects.create(job=job, from_status=S.PEER_REVIEW, to_status=S.VALUATION_IN_PROGRESS)
        JobTransition.objects.filter(pk=first.pk).update(created_at=now - datetime.timedelta(days=5))
        JobTransition.objects.filter(pk=latest.pk).update(created_at=now - datetime.timedelta(days=2))
        (row,) = listing(boss)["results"]
        latest.refresh_from_db()
        assert datetime.datetime.fromisoformat(row["stage_entered_at"]) == latest.created_at

    def test_without_a_transition_it_is_when_the_job_was_created(self, bank, boss, dan, pat):
        job = make_job(bank, dan, pat)
        (row,) = listing(boss)["results"]
        assert datetime.datetime.fromisoformat(row["stage_entered_at"]) == job.created_at

    def test_longest_in_stage_first(self, bank, boss, dan, pat):
        recent, long_ago = make_job(bank, dan, pat), make_job(bank, dan, pat)
        Job.objects.filter(pk=long_ago.pk).update(created_at=timezone.now() - datetime.timedelta(days=30))
        assert ids(listing(boss, ordering="in_stage")) == [long_ago.pk, recent.pk]


class TestCounts:
    @pytest.fixture
    def jobs(self, bank, dan, pat):
        other = make_user("other")
        return [
            make_job(bank, dan, pat, status=S.SETUP, building="Marina Gate 1"),
            make_job(bank, dan, pat, status=S.PEER_REVIEW, building="Marina Gate 2"),
            make_job(bank, dan, pat, status=S.ISSUED, building="Marina Gate 3"),
            make_job(bank, dan, pat, status=S.LOST, building="Marina Gate 4"),
            make_job(bank, other, pat, status=S.SETUP, building="Burj Vista"),
            make_job(bank, other, other, status=S.VALUATION_IN_PROGRESS, building="Burj Vista"),
        ]

    def counts(self, user, **params):
        res = client_for(user).get("/api/jobs/counts/", params)
        assert res.status_code == 200, res.json()
        return res.json()["views"]

    @pytest.mark.parametrize("q", [None, "marina"])
    def test_each_count_matches_the_list(self, jobs, boss, q):
        extra = {"q": q} if q else {}
        views = self.counts(boss, **extra)
        assert "open" in views
        for view, count in views.items():
            assert count == listing(boss, view=view, **extra)["count"], view

    def test_with_filters(self, jobs, boss):
        views = self.counts(boss, stage="setup", q="burj")
        assert views["all"] == 1 and views["open"] == 1 and views["lost"] == 0

    def test_a_non_admin_counts_only_their_jobs(self, jobs, dan, pat):
        views = self.counts(dan)
        assert "team" not in views  # Dan has no team.
        assert views == {"all": 3, "open": 2, "mine": 3, "review": 0, "lost": 1}
        assert self.counts(pat)["review"] == 1
        for view, count in views.items():
            assert count == listing(dan, view=view)["count"], view

    def test_a_manager_sees_the_team_count(self, jobs, dan):
        boss = make_user("lead", roles=[Role.VALUER])  # sees every job; Team narrows it
        dan.manager = boss
        dan.save()
        views = self.counts(boss)
        assert views["team"] == listing(boss, view="team")["count"] == 3
