"""The peer reviewer's changes during review (apps.jobs.suggestions): saved at
once and recorded (old -> new) for the lead to show, with the valuer told for
their information. Nothing waits on the valuer; the reviewer Approves or
Returns to valuer. Suggestions from before still accept or decline."""
import pytest

from apps.jobs.models import Job, ReviewerEdit
from apps.jobs.tabs import TAB_EDIT_ROLES
from apps.jobs.tests.test_tabs import bank, client_for, dan, job, patch
from apps.jobs.transitions import signoff_ready
from apps.jobs.workflow import JobStatus as S
from apps.notifications.models import Notification

pytestmark = pytest.mark.django_db

__all__ = ["bank", "dan", "job"]


@pytest.fixture
def in_review(job):
    Job.objects.filter(pk=job.pk).update(status=S.PEER_REVIEW)
    return Job.objects.get(pk=job.pk)


def suggest(user, job, tab, field, value, note=""):
    return client_for(user).post(f"/api/jobs/{job.pk}/suggestions/",
                                 {"tab": tab, "field": field, "value": value, "note": note}, format="json")


def detail(user, job):
    return client_for(user).get(f"/api/jobs/{job.pk}/").json()


class TestTheTabFormStaysClosed:
    @pytest.mark.parametrize("tab, values", [
        ("valuation", {"valuation_commentary": "Tightened wording."}),
        ("valuation", {"market_value": "900000"}),
        ("valuation", {"departures": "None, as instructed."}),
        ("checklist", {"dld_location_checked": True}),
        ("scheduling", {"call_remark": "x"}),
    ])
    def test_any_tab_is_refused(self, in_review, tab, values):
        res = patch(client_for(in_review.peer_reviewer), in_review, tab, values)
        assert res.status_code == 403, res.json()
        assert not ReviewerEdit.objects.exists()

    def test_tabs_are_read_only_but_open_to_reviewer_changes(self, in_review):
        tabs = detail(in_review.peer_reviewer, in_review)["tabs"]
        assert all(tabs[key]["can_edit"] is False for key in TAB_EDIT_ROLES if key in tabs)
        assert tabs["valuation"]["can_suggest"] is True
        assert tabs["review"]["can_suggest"] is False

    def test_two_actions_return_or_approve(self, in_review):
        actions = detail(in_review.peer_reviewer, in_review)["available_actions"]
        assert {"Return to valuer", "Approve"} <= {a["label"] for a in actions}

    def test_everyone_else_stays_frozen(self, in_review, dan):
        res = patch(client_for(dan), in_review, "valuation", {"valuation_commentary": "x"})
        assert res.status_code == 409 and res.json()["code"] == "frozen"


class TestReviewerChanges:
    def test_a_change_is_saved_and_recorded(self, in_review):
        before = in_review.valuation.departures
        res = suggest(in_review.peer_reviewer, in_review, "valuation", "departures", "None, as instructed.", "Clearer")
        assert res.status_code == 201, res.json()
        made = res.json()
        assert made["status"] == "changed" and made["note"] == "Clearer"
        assert made["old"] == before and made["new"] == "None, as instructed."
        assert Job.objects.get(pk=in_review.pk).valuation.departures == "None, as instructed."

    def test_the_valuer_is_told_once_per_lead(self, in_review, dan):
        reviewer = in_review.peer_reviewer
        suggest(reviewer, in_review, "valuation", "departures", "A")
        suggest(reviewer, in_review, "valuation", "valuation_commentary", "B")
        notes = Notification.objects.filter(recipient=dan, job=in_review, kind=Notification.REVIEWER_CHANGED)
        assert notes.count() == 1
        assert len(notes.get().extra["fields"]) == 2
        assert not Notification.objects.filter(recipient=reviewer, kind=Notification.REVIEWER_CHANGED).exists()

    def test_only_the_reviewer_during_review(self, in_review, dan):
        assert suggest(dan, in_review, "valuation", "departures", "x").status_code == 403
        Job.objects.filter(pk=in_review.pk).update(status=S.VALUATION_IN_PROGRESS)
        assert suggest(in_review.peer_reviewer, in_review, "valuation", "departures", "x").status_code == 403

    def test_values_are_checked_like_a_save(self, in_review):
        res = suggest(in_review.peer_reviewer, in_review, "valuation", "market_value", "-5")
        assert res.status_code == 400 and "market_value" in res.json()["errors"]

    def test_the_team_cant_be_changed_here(self, in_review):
        reviewer = in_review.peer_reviewer
        assert suggest(reviewer, in_review, "checklist", "valuer", reviewer.pk).status_code == 400

    def test_changing_again_updates_and_putting_it_back_removes_the_record(self, in_review):
        reviewer = in_review.peer_reviewer
        original = in_review.valuation.departures
        suggest(reviewer, in_review, "valuation", "departures", "A")
        suggest(reviewer, in_review, "valuation", "departures", "B")
        assert list(ReviewerEdit.objects.values_list("old_value", "new_value")) == [(original, "B")]
        suggest(reviewer, in_review, "valuation", "departures", original)
        assert not ReviewerEdit.objects.exists()
        assert Job.objects.get(pk=in_review.pk).valuation.departures == original

    def test_nothing_waits_on_the_valuer(self, in_review, dan):
        suggest(in_review.peer_reviewer, in_review, "valuation", "departures", "A")
        assert not any("answered" in b for b in signoff_ready(in_review))
        listed = client_for(dan).get("/api/jobs/").json()["results"]
        assert next(j for j in listed if j["id"] == in_review.pk)["reviewer_changes_to_accept"] == 0
        job = Job.objects.get(pk=in_review.pk)
        assert job.status == S.PEER_REVIEW
        assert detail(dan, job)["progress"]["sub_status"] == "Awaiting peer review"

    def test_everyone_sees_the_changes(self, in_review, dan):
        suggest(in_review.peer_reviewer, in_review, "valuation", "departures", "A")
        shown = detail(dan, in_review)["suggestions"]
        assert shown[0]["status"] == "changed" and shown[0]["new_text"] == "A"
        activity = client_for(dan).get(f"/api/jobs/{in_review.pk}/activity/").json()
        assert any(i["kind"] in {"suggest", "edit"} for i in activity)


class TestEarlierSuggestions:
    """Suggestions recorded before changes were saved directly can still be
    accepted or declined by the valuer, and don't hold up sign-off."""

    @pytest.fixture
    def old(self, in_review):
        return ReviewerEdit.objects.create(job=in_review, tab_key="valuation", field_key="departures",
                                           label="Departures", old_value="", new_value="Old idea",
                                           by=in_review.peer_reviewer)

    def test_accept(self, in_review, dan, old):
        assert not any("answered" in b for b in signoff_ready(in_review))
        res = client_for(dan).post(f"/api/jobs/{in_review.pk}/suggestions/{old.pk}/accept/")
        assert res.status_code == 200 and res.json()["status"] == "accepted"
        assert Job.objects.get(pk=in_review.pk).valuation.departures == "Old idea"

    def test_decline_needs_a_reason(self, in_review, dan, old):
        url = f"/api/jobs/{in_review.pk}/suggestions/{old.pk}/decline/"
        assert client_for(dan).post(url, {"reason": " "}, format="json").status_code == 400
        res = client_for(dan).post(url, {"reason": "The original is right."}, format="json")
        assert res.json()["status"] == "declined"
