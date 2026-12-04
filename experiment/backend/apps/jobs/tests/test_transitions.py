"""Moving a job through its lifecycle over the API: who may, what blocks it,
and what the reviewer's comments leave behind (CLAUDE.md §3)."""
import datetime
from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import Role, User
from apps.audit.models import AuditLog
from apps.banks.models import Bank
from apps.jobs.models import Job, JobTransition, Property
from apps.jobs.workflow import ALLOWED_TRANSITIONS, SIGN_OFF, TRANSITION_RULES, JobStatus
from apps.media_files.tests.helpers import attach_media

pytestmark = pytest.mark.django_db

S = JobStatus


def make_user(name, roles=None):
    return User.objects.create(username=name, email=f"{name}@example.com", first_name=name.title(), roles=roles or [])


@pytest.fixture
def dan():
    return make_user("dan")


@pytest.fixture
def pat():
    return make_user("pat")


@pytest.fixture
def job(dan, pat):
    """Dan works the job; Pat is the independent peer reviewer."""
    return Job.objects.create(
        bank=Bank.objects.create(name="Test Bank"),
        property=Property.objects.create(building_name="Marina Gate 1"),
        valuer=dan, inspected_by=dan, registered_valuer=dan, peer_reviewer=pat,
    )


def client_for(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def move(client, job, to, comments="", frm=None):
    job.refresh_from_db()
    return client.post(
        f"/api/jobs/{job.pk}/transitions/",
        {"from": frm or job.status, "to": to, "comments": comments},
        format="json",
    )


def fill_everything(job):
    """Every required field, so the review gate has nothing to complain about."""
    job.date_of_instruction = datetime.date(2026, 8, 26)
    job.coi_check = "no"
    job.save()
    job.property.applicant_name = "A. Applicant"
    job.property.save()
    for model, values in (
        (job.scheduling, {"call_status": "answered_scheduled",
                          "inspection_booked_at": datetime.datetime(2026, 8, 26, 10, 0, tzinfo=datetime.UTC)}),
        (job.summary, {"property_category": "apartment"}),
        (job.inspection, {"inspection_date": datetime.date(2026, 8, 26), "inspection_type": "full"}),
        (job.location, {"property_status": "complete", "built_about": 2015}),
        (job.valuation, {"interest_valued": "international_freehold", "bua_sqm": "48.22",
                         "disclosure": "No conflicts.",
                         "valuation_date": datetime.date(2026, 8, 26), "report_date": datetime.date(2026, 8, 28),
                         "market_value": "725000"}),
    ):
        for key, value in values.items():
            setattr(model, key, value)
        model.save()
    # A full inspection needs its photographs, and every job a document.
    uploader, _ = User.objects.get_or_create(
        username="media-admin", defaults={"email": "media-admin@example.com", "roles": [Role.ADMIN]}
    )
    attach_media(job, uploader)
    # And three comparables ticked for the report.
    from decimal import Decimal

    from apps.evidence.models import Comparable, JobComparable

    for i in range(3):
        comparable = Comparable.objects.create(source="bayut", price_aed=Decimal("700000") + i,
                                               bua_sqm=Decimal("48.31"))
        JobComparable.objects.get_or_create(job=job, comparable=comparable, defaults={"order": i})
    # ...and the AVM run on them, as the Evidence tab now requires.
    from apps.evidence.models import AVMRun

    job.refresh_from_db()
    AVMRun.objects.create(
        job=job, job_version=job.version, suggested_value=Decimal("725000"), low_value=Decimal("700000"),
        high_value=Decimal("750000"), aed_per_sqft=Decimal("1397.00"), confidence="medium",
        inputs={"comparable_ids": list(
            job.job_comparables.filter(selected=True).values_list("comparable_id", flat=True))},
        workings={"subject_bua_sqft": str(Job.objects.get(pk=job.pk).valuation.bua_sqft)},
    )


def get_to(job, status):
    """Walks a job to `status` through the model, as setup for a test."""
    path = [S.SETUP, S.INSPECTION_SCHEDULED, S.INSPECTED, S.VALUATION_IN_PROGRESS, S.PEER_REVIEW, S.APPROVED_SIGNED]
    for step in path:
        job.transition_to(step)
        if step == status:
            break
    return job


# --- the rules table --------------------------------------------------------------------


class TestRulesTable:
    def test_every_allowed_move_has_a_rule(self):
        """A move with no rule could never be made through the API."""
        # Marking a lead lost has its own action (apps.jobs.lost).
        allowed = {(a, b) for a, targets in ALLOWED_TRANSITIONS.items() for b in targets if b != S.LOST}
        # Approval only happens as part of the reviewer's sign-off.
        assert allowed - set(TRANSITION_RULES) == {(S.PEER_REVIEW, S.APPROVED_SIGNED)}

    def test_every_rule_is_an_allowed_move(self):
        """Or an in-place action, which records something without moving."""
        allowed = {(a, b) for a, targets in ALLOWED_TRANSITIONS.items() for b in targets}
        moves = {key for key, rule in TRANSITION_RULES.items() if not rule.action}
        assert moves - {SIGN_OFF} <= allowed
        assert all(a == b for (a, b), rule in TRANSITION_RULES.items() if rule.action)

    def test_roles_are_real_roles(self):
        valid = {r.value for r in Role}
        for rule in TRANSITION_RULES.values():
            assert rule.roles <= valid

    def test_only_the_assigned_reviewer_can_sign_off_or_return(self):
        for key in (SIGN_OFF, (S.PEER_REVIEW, S.VALUATION_IN_PROGRESS)):
            assert TRANSITION_RULES[key].roles == {Role.PEER_REVIEWER}

    def test_returns_and_reopens_need_a_reason(self):
        assert TRANSITION_RULES[(S.PEER_REVIEW, S.VALUATION_IN_PROGRESS)].comments_required
        assert TRANSITION_RULES[(S.APPROVED_SIGNED, S.VALUATION_IN_PROGRESS)].comments_required


# --- the working path -----------------------------------------------------------------------


class TestEarlyStages:
    def test_walks_to_valuation(self, job, dan):
        client = client_for(dan)
        for to in (S.SETUP, S.INSPECTION_SCHEDULED, S.INSPECTED, S.VALUATION_IN_PROGRESS):
            res = move(client, job, to)
            assert res.status_code == 200, res.json()
            assert res.json()["status"] == to
        job.refresh_from_db()
        assert job.inspection_scheduled_at and job.inspected_at

    def test_each_move_is_logged_with_who(self, job, dan):
        move(client_for(dan), job, S.SETUP)
        entry = JobTransition.objects.get(job=job)
        assert (entry.from_status, entry.to_status, entry.by) == (S.INSTRUCTION_RECEIVED, S.SETUP, dan)

    def test_the_status_change_is_audited_to_the_user(self, job, dan):
        move(client_for(dan), job, S.SETUP)
        entry = AuditLog.objects.get(job=job, field_name="status")
        assert entry.changed_by == dan and entry.new_value == S.SETUP

    def test_cannot_skip_a_stage(self, job, dan):
        res = move(client_for(dan), job, S.INSPECTED)
        assert res.status_code == 409 and res.json()["code"] == "not_allowed"
        job.refresh_from_db()
        assert job.status == S.INSTRUCTION_RECEIVED

    def test_review_can_be_asked_for_from_any_stage_once_everything_is_in(self, job, dan):
        """Stages don't lock anything; only the review gate (every required
        field and the media) decides."""
        res = move(client_for(dan), job, S.PEER_REVIEW)
        assert res.status_code == 422 and res.json()["code"] == "blocked"
        fill_everything(job)
        res = move(client_for(dan), job, S.PEER_REVIEW)
        assert res.status_code == 200, res.json()

    def test_an_out_of_date_screen_is_refused(self, job, dan):
        client = client_for(dan)
        move(client, job, S.SETUP)
        res = move(client, job, S.INSPECTION_SCHEDULED, frm=S.INSTRUCTION_RECEIVED)
        assert res.status_code == 409 and res.json()["code"] == "stale"

    def test_from_and_to_are_required(self, job, dan):
        res = client_for(dan).post(f"/api/jobs/{job.pk}/transitions/", {"to": S.SETUP}, format="json")
        assert res.status_code == 400


# --- sending for review ----------------------------------------------------------------------


class TestSendForReview:
    @pytest.fixture
    def ready_job(self, job):
        fill_everything(job)
        return get_to(job, S.VALUATION_IN_PROGRESS)

    def test_blocked_until_every_tab_is_complete(self, job, dan):
        get_to(job, S.VALUATION_IN_PROGRESS)
        res = move(client_for(dan), job, S.PEER_REVIEW)
        assert res.status_code == 422 and res.json()["code"] == "blocked"
        blockers = " ".join(res.json()["blockers"])
        assert "Valuation › Valuation: Interest Valued" in blockers

    def test_the_blockers_are_also_shown_up_front(self, job, dan):
        get_to(job, S.VALUATION_IN_PROGRESS)
        actions = client_for(dan).get(f"/api/jobs/{job.pk}/").json()["available_actions"]
        send = next(a for a in actions if a["to"] == S.PEER_REVIEW)
        assert send["enabled"] is False and send["blockers"]

    def test_hidden_required_fields_do_not_block(self, ready_job, dan):
        """An apartment has no plot area; it must not hold up review."""
        assert move(client_for(dan), ready_job, S.PEER_REVIEW).status_code == 200

    def test_needs_a_peer_reviewer(self, ready_job, dan):
        Job.objects.filter(pk=ready_job.pk).update(peer_reviewer=None)
        res = move(client_for(dan), ready_job, S.PEER_REVIEW)
        assert res.status_code == 422 and "Assign a peer reviewer" in " ".join(res.json()["blockers"])

    @pytest.mark.parametrize("field", ["valuer", "registered_valuer"])
    def test_the_valuer_cannot_review_their_own_work(self, ready_job, dan, field):
        Job.objects.filter(pk=ready_job.pk).update(peer_reviewer=dan)
        res = move(client_for(dan), ready_job, S.PEER_REVIEW)
        assert res.status_code == 422 and "someone other than" in " ".join(res.json()["blockers"])

    def test_commentary_fills_from_the_lead_and_what_is_left_goes_back_to_the_valuer(self, ready_job, dan):
        """Send for review fills the commentary's blanks the lead can answer
        and keeps that even though the gate refuses: the valuer's blank is
        theirs to write, and the reviewer never sees it."""
        ready_job.valuation.valuation_commentary = (
            "Brokers report offers of around AED xxxxx, with views of [the frontage only the valuer saw].")
        ready_job.valuation.save()
        res = move(client_for(dan), ready_job, S.PEER_REVIEW)
        assert res.status_code == 422
        assert "[the frontage only the valuer saw]" in " ".join(res.json()["blockers"])
        saved = Job.objects.get(pk=ready_job.pk).valuation.valuation_commentary
        assert "AED 725,000" in saved and "xxxxx" not in saved

    def test_the_commentary_fill_endpoint_returns_what_is_left(self, ready_job, dan):
        res = client_for(dan).post(f"/api/jobs/{ready_job.pk}/commentary/fill/",
                                   {"text": "Valued around AED xxxxx; [a view]."}, format="json")
        assert res.status_code == 200
        assert res.json() == {"text": "Valued around AED 725,000; [a view].", "left": ["[a view]"]}

    def test_the_peer_reviewer_override_lets_them_review_their_own_work(self, ready_job, dan):
        dan.roles = [Role.VALUER, Role.PEER_REVIEW_OVERRIDE]
        dan.save()
        Job.objects.filter(pk=ready_job.pk).update(peer_reviewer=dan)
        assert move(client_for(dan), ready_job, S.PEER_REVIEW).status_code == 200

    def test_independence_can_be_switched_off(self, ready_job, dan, settings):
        settings.PEER_REVIEW_REQUIRES_INDEPENDENT_REVIEWER = False
        Job.objects.filter(pk=ready_job.pk).update(peer_reviewer=dan)
        assert move(client_for(dan), ready_job, S.PEER_REVIEW).status_code == 200

    def test_data_is_frozen_once_it_is_with_the_reviewer(self, ready_job, dan):
        move(client_for(dan), ready_job, S.PEER_REVIEW)
        res = client_for(dan).patch(
            f"/api/jobs/{ready_job.pk}/tabs/valuation/",
            {"base_version": 0, "values": {"market_value": "999999"}}, format="json",
        )
        assert res.status_code == 409 and res.json()["code"] == "frozen"


# --- review ------------------------------------------------------------------------------------


class TestReview:
    @pytest.fixture
    def in_review(self, job):
        fill_everything(job)
        return get_to(job, S.PEER_REVIEW)

    def test_returning_needs_a_reason(self, in_review, pat):
        res = move(client_for(pat), in_review, S.VALUATION_IN_PROGRESS)
        assert res.status_code == 400 and "comments" in res.json()["errors"]
        in_review.refresh_from_db()
        assert in_review.status == S.PEER_REVIEW

    def test_a_return_keeps_the_reason_and_unfreezes_the_data(self, in_review, pat, dan):
        res = move(client_for(pat), in_review, S.VALUATION_IN_PROGRESS, "Comparable 3 is a different size band.")
        assert res.status_code == 200
        in_review.refresh_from_db()
        assert in_review.peer_review_comments == "Comparable 3 is a different size band."
        edit = client_for(dan).patch(
            f"/api/jobs/{in_review.pk}/tabs/valuation/",
            {"base_version": 0, "values": {"market_value": "700000"}}, format="json",
        )
        assert edit.status_code == 200

    def test_comments_are_listed_newest_first_with_who(self, in_review, pat, dan):
        move(client_for(pat), in_review, S.VALUATION_IN_PROGRESS, "First pass: see comps.")
        move(client_for(dan), in_review, S.PEER_REVIEW)
        move(client_for(pat), in_review, S.VALUATION_IN_PROGRESS, "Second pass: still off.")
        log = client_for(dan).get(f"/api/jobs/{in_review.pk}/transitions/").json()
        assert [e["comments"] for e in log if e["comments"]] == ["Second pass: still off.", "First pass: see comps."]
        assert log[0]["who"] == "Pat" and log[0]["label"] == "Return to valuer"

    def test_sign_off_says_what_still_blocks_the_final_report(self, in_review, pat):
        """The full sign-off is in apps/reports/tests/test_issue.py; here the
        reviewer has no RERA licence on file, which the report needs."""
        res = move(client_for(pat), in_review, S.ISSUED)
        assert res.status_code == 422
        assert any("Peer reviewer's RERA licence" in b for b in res.json()["blockers"])
        in_review.refresh_from_db()
        assert in_review.status == S.PEER_REVIEW

    def test_the_valuer_cannot_sign_off_their_own_work(self, in_review, dan):
        res = move(client_for(dan), in_review, S.ISSUED)
        assert res.status_code == 403 and res.json()["code"] == "forbidden"

    def test_with_the_override_the_valuer_signs_off_their_own_work(self, job, dan):
        dan.roles = [Role.VALUER, Role.PEER_REVIEW_OVERRIDE]
        dan.save()
        Job.objects.filter(pk=job.pk).update(peer_reviewer=dan)
        job.refresh_from_db()
        fill_everything(job)
        in_review = get_to(job, S.PEER_REVIEW)
        res = move(client_for(dan), in_review, S.ISSUED)
        # Allowed to sign off: what's left is only the report's own checks
        # (as in the reviewer's sign-off test above), never the role.
        assert res.status_code != 403, res.json()
        assert not any("someone other than" in b for b in res.json().get("blockers", []))

    def test_a_platform_admin_cannot_stand_in_for_the_reviewer(self, in_review):
        """A review only means something if the assigned person did it."""
        boss = make_user("boss", roles=[Role.ADMIN])
        assert move(client_for(boss), in_review, S.ISSUED).status_code == 403
        assert move(client_for(boss), in_review, S.VALUATION_IN_PROGRESS, "no").status_code == 403

    def test_reviewer_sees_sign_off_and_return_the_valuer_sees_neither(self, in_review, pat, dan):
        as_reviewer = client_for(pat).get(f"/api/jobs/{in_review.pk}/").json()["available_actions"]
        as_valuer = client_for(dan).get(f"/api/jobs/{in_review.pk}/").json()["available_actions"]
        assert {a["label"] for a in as_reviewer} == {"Sign off", "Return to valuer"}
        assert as_valuer == []


class TestAfterApproval:
    @pytest.fixture
    def approved(self, job, dan):
        fill_everything(job)
        Job.objects.filter(pk=job.pk).update(counter_signatory=dan)
        job.refresh_from_db()
        return get_to(job, S.APPROVED_SIGNED)

    def test_reopening_needs_a_reason_and_unfreezes(self, approved, pat):
        assert move(client_for(pat), approved, S.VALUATION_IN_PROGRESS).status_code == 400
        res = move(client_for(pat), approved, S.VALUATION_IN_PROGRESS, "Wrong BUA source on the title deed.")
        assert res.status_code == 200 and res.json()["status"] == S.VALUATION_IN_PROGRESS

    def test_issuing_is_for_admins_only(self, approved, dan):
        """The full issue flow is in apps/reports/tests/test_issue.py."""
        assert move(client_for(dan), approved, S.ISSUED).status_code == 403
        offered = client_for(dan).get(f"/api/jobs/{approved.pk}/").json()["available_actions"]
        assert all(a["to"] != S.ISSUED for a in offered)


# --- roles and locking -----------------------------------------------------------------------------


class TestRolesAndLocks:
    def test_an_inspector_cannot_send_for_review(self, job):
        ines = make_user("ines")
        Job.objects.filter(pk=job.pk).update(inspected_by=ines, valuer=None, registered_valuer=None)
        job.refresh_from_db()  # a stale instance would write the old roles back
        get_to(job, S.VALUATION_IN_PROGRESS)
        assert move(client_for(ines), job, S.PEER_REVIEW).status_code == 403

    def test_an_inspector_can_mark_a_job_inspected(self, job):
        ines = make_user("ines")
        Job.objects.filter(pk=job.pk).update(inspected_by=ines, valuer=None, registered_valuer=None)
        job.refresh_from_db()  # a stale instance would write the old roles back
        get_to(job, S.INSPECTION_SCHEDULED)
        assert move(client_for(ines), job, S.INSPECTED).status_code == 200

    def test_someone_with_no_role_cannot_even_see_it(self, job):
        assert move(client_for(make_user("stranger")), job, S.SETUP).status_code == 404

    def test_an_issued_job_offers_nothing_and_refuses_everything(self, job, dan):
        Job.objects.filter(pk=job.pk).update(is_locked=True, status=S.ISSUED)
        assert client_for(dan).get(f"/api/jobs/{job.pk}/").json()["available_actions"] == []
        res = move(client_for(dan), job, S.VALUATION_IN_PROGRESS, "x")
        assert res.status_code == 409 and res.json()["code"] == "locked"

    def test_unauthenticated_is_refused(self, job):
        res = APIClient().post(f"/api/jobs/{job.pk}/transitions/", {"from": "a", "to": "b"}, format="json")
        assert res.status_code in (401, 403)


class TestStagesFollowTheTabs:
    def patch(self, user, job, tab, values):
        version = client_for(user).get(f"/api/jobs/{job.pk}/").json()["tabs"][tab]["version"]
        res = client_for(user).patch(
            f"/api/jobs/{job.pk}/tabs/{tab}/", {"values": values, "base_version": version}, format="json"
        )
        assert res.status_code == 200, res.json()
        job.refresh_from_db()
        return job.status

    def next(self, user, job, stage):
        res = client_for(user).post(f"/api/jobs/{job.pk}/advance/", {"stage": stage}, format="json")
        if res.status_code != 200:
            return res
        job.refresh_from_db()
        return job.status

    def test_an_edit_never_moves_the_job(self, job, dan):
        """Only Next moves a job: not a save, not an upload."""
        assert self.patch(dan, job, "summary", {"makani_number": "1"}) == S.INSTRUCTION_RECEIVED

    def test_a_complete_setup_stage_moves_on_to_inspection(self, job, dan):
        job.date_of_instruction = datetime.date(2026, 8, 26)
        job.coi_check = "no"
        job.save()
        # Setup is now just Instructions and Property Address (ops); the Check
        # List and Preliminary Check moved into the Inspection stage.
        assert self.patch(dan, job, "summary", {"property_category": "apartment"}) == S.INSTRUCTION_RECEIVED
        valuation = {"interest_valued": "international_freehold", "bua_sqm": "48.22", "disclosure": "No conflicts."}
        assert self.patch(dan, job, "valuation", valuation) == S.INSTRUCTION_RECEIVED
        # A complete stage waits for Next (QA #9).
        assert self.patch(dan, job, "address", {"applicant_name": "A. Applicant"}) == S.INSTRUCTION_RECEIVED
        assert self.next(dan, job, "setup") == S.SCHEDULING
        assert self.next(dan, job, "scheduling").status_code == 409  # not booked yet
        assert self.patch(dan, job, "scheduling", {"call_status": "answered_scheduled",
                                                   "inspection_booked_at": "2026-08-27T10:00:00+04:00"}) == \
            S.SCHEDULING
        assert self.next(dan, job, "scheduling") == S.INSPECTION_SCHEDULED
        assert self.next(dan, job, "setup") == S.INSPECTION_SCHEDULED  # never back
        moves = list(JobTransition.objects.filter(job=job).order_by("id").values_list("to_status", flat=True))
        assert moves == [S.SETUP, S.SCHEDULING, S.INSPECTION_SCHEDULED]

    def test_it_never_moves_a_job_back_or_out_of_review(self, job, dan):
        fill_everything(job)
        Job.objects.filter(pk=job.pk).update(status=S.PEER_REVIEW)
        job.refresh_from_db()
        from apps.jobs.transitions import sync_stage

        sync_stage(job, dan)
        assert job.status == S.PEER_REVIEW


class TestValuationHoldsUpTheValuationStage:
    """Interest Valued, BUA and Disclosure moved to Valuation (Fields v3):
    they no longer hold up Inspection, and they hold up Valuation."""

    MOVED = ("interest_valued", "bua_sqm", "disclosure")

    def blank_moved(self, job):
        job.valuation.interest_valued, job.valuation.bua_sqm, job.valuation.disclosure = "", None, ""
        job.valuation.save()

    def test_next_on_inspection_does_not_wait_for_them(self, job, dan):
        fill_everything(job)
        self.blank_moved(job)
        Job.objects.filter(pk=job.pk).update(status=S.INSPECTION_SCHEDULED)
        res = client_for(dan).post(f"/api/jobs/{job.pk}/advance/", {"stage": "inspection"}, format="json")
        assert res.status_code == 200, res.json()
        assert res.json()["status"] == S.VALUATION_IN_PROGRESS

    def test_sending_for_review_is_refused_while_they_are_empty(self, job, dan):
        fill_everything(job)
        self.blank_moved(job)
        get_to(job, S.VALUATION_IN_PROGRESS)
        res = move(client_for(dan), job, S.PEER_REVIEW)
        assert res.status_code == 422 and res.json()["code"] == "blocked"
        blocker = next(b for b in res.json()["blockers"] if b.startswith("Valuation › Valuation: "))
        assert all(label in blocker for label in ("Interest Valued", "BUA (sqm)", "Disclosure"))
        assert not any(b.startswith("Inspection › Preliminary Check: ") for b in res.json()["blockers"])


class TestMissingItemsNameTheirStage:
    def test_review_blockers_say_which_stage_and_section(self, job, dan):
        blockers = client_for(dan).get(f"/api/jobs/{job.pk}/").json()["available_actions"]
        review = next(a for a in blockers if a["to"] == S.PEER_REVIEW)["blockers"]
        assert any(b.startswith("Inspection › Preliminary Check: ") for b in review)
        assert any(b.startswith("Valuation › Documents: ") for b in review)


class TestAvmBlocksReview:
    DEVIATION = "Valuation › Valuation: Reason the Market Value differs from the AVM"

    def blockers(self, job, dan):
        res = move(client_for(dan), job, S.PEER_REVIEW)
        return " ".join(res.json().get("blockers", [])), res

    def test_reason_needed_when_over_threshold(self, job, dan):
        fill_everything(job)
        get_to(job, S.VALUATION_IN_PROGRESS)
        job.valuation.market_value = Decimal("900000")  # AVM run suggests 725,000
        job.valuation.save()
        text, res = self.blockers(job, dan)
        assert res.status_code == 422 and self.DEVIATION in text
        job.valuation.avm_deviation_reason = "Unit has a rare upgrade"
        job.valuation.save()
        assert move(client_for(dan), job, S.PEER_REVIEW).status_code == 200

    def test_missing_and_stale_avm_block(self, job, dan):
        from apps.evidence.models import AVMRun, Comparable, JobComparable

        fill_everything(job)
        get_to(job, S.VALUATION_IN_PROGRESS)
        AVMRun.objects.all().delete()
        text, _ = self.blockers(job, dan)
        assert "AVM run on the ticked comparables" in text
        job.refresh_from_db()
        AVMRun.objects.create(job=job, job_version=job.version, suggested_value=Decimal("725000"),
                              low_value=Decimal("700000"), high_value=Decimal("750000"),
                              aed_per_sqft=Decimal("1397"), confidence="medium",
                              inputs={"comparable_ids": list(job.job_comparables.filter(selected=True)
                                                             .values_list("comparable_id", flat=True))},
                              workings={"subject_bua_sqft": str(job.valuation.bua_sqft)})
        c = Comparable.objects.create(source="bayut", price_aed=Decimal("710000"), bua_sqm=Decimal("48.31"))
        JobComparable.objects.create(job=job, comparable=c, order=9)
        text, _ = self.blockers(job, dan)
        assert "AVM re-run" in text
