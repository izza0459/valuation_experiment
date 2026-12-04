"""Return comments: what the reviewer asked for, the valuer's reply and a
resolved state. A record only: it never blocks or warns on sign-off."""
import pytest

from apps.audit.models import AuditLog
from apps.jobs.models import ReturnComment
from apps.jobs.tests.test_transitions import client_for, dan, fill_everything, get_to, job, move, pat
from apps.jobs.transitions import signoff_ready
from apps.jobs.workflow import JobStatus as S

pytestmark = pytest.mark.django_db

__all__ = ["dan", "job", "pat"]


@pytest.fixture
def in_review(job):
    fill_everything(job)
    return get_to(job, S.PEER_REVIEW)


def returned(job, dan, pat, text="Comparable 3 is a different size band."):
    move(client_for(pat), job, S.VALUATION_IN_PROGRESS, text)
    return ReturnComment.objects.get(job=job)


def resolve(client, job, comment, resolved):
    return client.post(
        f"/api/jobs/{job.pk}/return-comments/{comment.pk}/resolve/", {"resolved": resolved}, format="json"
    )


class TestReturnComments:
    def test_a_return_creates_one_comment(self, in_review, dan, pat):
        comment = returned(in_review, dan, pat)
        assert comment.text == "Comparable 3 is a different size band."
        assert comment.by == pat and not comment.reply and comment.resolved_at is None

    def test_a_reopen_also_creates_one(self, job, dan, pat):
        fill_everything(job)
        get_to(job, S.APPROVED_SIGNED)
        res = move(client_for(pat), job, S.VALUATION_IN_PROGRESS, "Reopened for a new rent figure.")
        assert res.status_code == 200, res.json()
        assert ReturnComment.objects.get(job=job).text == "Reopened for a new rent figure."

    def test_resending_with_a_reply_stores_it(self, in_review, dan, pat):
        comment = returned(in_review, dan, pat)
        res = move(client_for(dan), in_review, S.PEER_REVIEW, "Fixed the BUA")
        assert res.status_code == 200, res.json()
        comment.refresh_from_db()
        assert comment.reply == "Fixed the BUA"
        assert comment.replied_by == dan and comment.replied_at is not None

    def test_resending_without_a_reply_leaves_it_empty(self, in_review, dan, pat):
        comment = returned(in_review, dan, pat)
        assert move(client_for(dan), in_review, S.PEER_REVIEW).status_code == 200
        comment.refresh_from_db()
        assert comment.reply == "" and comment.replied_at is None

    def test_the_reviewer_resolves_and_unresolves(self, in_review, dan, pat):
        comment = returned(in_review, dan, pat)
        move(client_for(dan), in_review, S.PEER_REVIEW)
        res = resolve(client_for(pat), in_review, comment, True)
        assert res.status_code == 200 and res.json()["resolved"] is True
        comment.refresh_from_db()
        assert comment.resolved_by == pat and comment.resolved_at is not None
        res = resolve(client_for(pat), in_review, comment, False)
        assert res.status_code == 200 and res.json()["resolved"] is False
        comment.refresh_from_db()
        assert comment.resolved_by is None and comment.resolved_at is None

    def test_an_unresolved_comment_is_not_a_blocker(self, in_review, dan, pat):
        before = signoff_ready(in_review)
        returned(in_review, dan, pat)
        move(client_for(dan), in_review, S.PEER_REVIEW)
        in_review.refresh_from_db()
        assert signoff_ready(in_review) == before
        assert not any("comment" in b.lower() for b in signoff_ready(in_review))

    def test_the_valuer_cannot_resolve(self, in_review, dan, pat):
        comment = returned(in_review, dan, pat)
        move(client_for(dan), in_review, S.PEER_REVIEW)
        res = resolve(client_for(dan), in_review, comment, True)
        assert res.status_code == 403 and res.json()["code"] == "forbidden"

    def test_refused_when_the_job_is_not_in_review(self, in_review, dan, pat):
        comment = returned(in_review, dan, pat)  # back with the valuer
        res = resolve(client_for(pat), in_review, comment, True)
        assert res.status_code == 409 and res.json()["code"] == "not_allowed"

    def test_resolving_is_audited(self, in_review, dan, pat):
        comment = returned(in_review, dan, pat)
        move(client_for(dan), in_review, S.PEER_REVIEW)
        resolve(client_for(pat), in_review, comment, True)
        assert AuditLog.objects.filter(
            job=in_review, model_name="ReturnComment", field_name="resolved_at", changed_by=pat
        ).exists()

    def test_the_job_detail_lists_them_newest_first(self, in_review, dan, pat):
        returned(in_review, dan, pat, "First.")
        move(client_for(dan), in_review, S.PEER_REVIEW, "Done.")
        move(client_for(pat), in_review, S.VALUATION_IN_PROGRESS, "Second.")
        data = client_for(dan).get(f"/api/jobs/{in_review.pk}/").json()
        assert [c["text"] for c in data["return_comments"]] == ["Second.", "First."]
        assert data["return_comments"][1]["reply"] == "Done."
        assert data["return_comments"][0]["resolved"] is False
        assert data["can_resolve_return_comments"] is False
