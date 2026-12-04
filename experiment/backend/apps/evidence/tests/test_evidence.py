"""The Evidence tab: comparables entered by hand, ticked for the report, and the
AVM that runs on them (CLAUDE.md §6)."""
from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.banks.models import Bank
from apps.evidence import avm
from apps.evidence.models import AVMRun, Comparable, JobComparable
from apps.jobs.models import Job, Property
from apps.jobs.workflow import JobStatus
from apps.reports.context import build_context

pytestmark = pytest.mark.django_db


@pytest.fixture
def dan():
    return User.objects.create(username="dan", email="dan@example.com", first_name="Dan")


@pytest.fixture
def job(dan):
    j = Job.objects.create(bank=Bank.objects.create(name="Bank"), property=Property.objects.create(), valuer=dan)
    j.valuation.bua_sqft = Decimal("1000")
    j.valuation.save()
    return Job.objects.get(pk=j.pk)


def client_for(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def add(user, job, **overrides):
    body = {"source": "bayut", "link": "https://www.bayut.com/property/details-1.html", "building_name": "Marina Gate",
            "community_name": "Dubai Marina", "property_type": "Apartment", "beds": 1, "floor": "12", "view": "Sea",
            "bua_sqft": "1000", "price_aed": "1500000", "transaction_date": "2026-08-01", "status": "asking",
            "notes": "Agent says offers at 1.45m."}
    body.update(overrides)
    return client_for(user).post(f"/api/jobs/{job.pk}/evidence/", body, format="json")


class TestSqmInput:
    def test_areas_are_entered_in_sqm_and_sqft_follows(self, job, dan):
        res = add(dan, job, bua_sqft="", bua_sqm="92.90", plot_area_sqm="418")
        assert res.status_code == 201, res.json()
        c = Comparable.objects.get()
        assert (str(c.bua_sqm), str(c.bua_sqft), str(c.plot_area_sqft)) == ("92.90", "999.97", "4499.31")


class TestEvidenceIsComplete:
    def test_three_ticked_comparables_complete_it(self, job, dan):
        from apps.jobs.tabs import tab_completion, visibility_context

        for i in range(3):
            assert tab_completion("evidence", visibility_context(job))["pct"] == 0
            add(dan, job, building_name=f"Tower {i}")
        # The AVM must be run on the ticked comparables too.
        assert tab_completion("evidence", visibility_context(job)) == {
            "pct": 50, "missing": ["AVM run on the ticked comparables"]}
        assert client_for(dan).post(f"/api/jobs/{job.pk}/avm/").status_code in (200, 201)
        assert tab_completion("evidence", visibility_context(job)) == {"pct": 100, "missing": []}


class TestManualEntry:
    def test_a_comparable_is_added_ticked_with_its_rate(self, job, dan):
        res = add(dan, job)
        assert res.status_code == 201, res.json()
        data = res.json()
        assert data["selected"] is True and data["aed_per_sqft"] == "1500.00"
        assert data["source_label"] == "Bayut" and data["link"].startswith("https://")
        assert Comparable.objects.get().created_by == dan

    def test_source_price_and_bua_are_required(self, job, dan):
        res = client_for(dan).post(f"/api/jobs/{job.pk}/evidence/", {"notes": "x"}, format="json")
        assert res.status_code == 400
        assert {"source", "price_aed", "bua_sqm"} <= set(res.json()["errors"])

    @pytest.mark.parametrize("field,value", [
        ("link", "bayut.com/x"), ("price_aed", "-5"), ("bua_sqft", "abc"), ("source", "zillow"),
        ("status", "maybe"), ("transaction_date", "yesterday"),
    ])
    def test_bad_values_are_refused(self, job, dan, field, value):
        assert field in add(dan, job, **{field: value}).json()["errors"]

    def test_it_can_be_unticked_edited_and_removed(self, job, dan):
        link_id = add(dan, job).json()["id"]
        client = client_for(dan)
        res = client.patch(f"/api/jobs/{job.pk}/evidence/{link_id}/", {"selected": False, "price_aed": "1600000"},
                           format="json")
        assert res.status_code == 200 and res.json()["selected"] is False
        assert res.json()["aed_per_sqft"] == "1600.00"
        assert client.delete(f"/api/jobs/{job.pk}/evidence/{link_id}/").status_code == 204
        assert not Comparable.objects.exists()

    def test_someone_without_a_valuer_role_cannot_add(self, job):
        stranger = User.objects.create(username="pat", email="pat@example.com")
        job.peer_reviewer = stranger
        job.save()
        assert add(stranger, job).status_code == 403

    def test_frozen_during_review(self, job, dan):
        Job.objects.filter(pk=job.pk).update(status=JobStatus.PEER_REVIEW)
        assert add(dan, job).status_code == 409


class TestAvm:
    def comparable(self, price, bua="1000"):
        return Comparable(source="bayut", price_aed=Decimal(price), bua_sqft=Decimal(bua))

    def test_median_rate_times_bua_rounded_to_a_thousand(self):
        result = avm.compute([self.comparable(p) for p in ("1400000", "1500000", "1650000")], Decimal("850"))
        assert result["aed_per_sqft"] == Decimal("1500.00")
        assert result["suggested_value"] == Decimal("1275000")  # 1,500 x 850
        assert (result["low_value"], result["high_value"]) == (Decimal("1190000"), Decimal("1403000"))
        assert result["confidence"] == "medium"

    def test_confidence_follows_count_and_agreement(self):
        tight = [self.comparable(p) for p in ("1480000", "1500000", "1500000", "1510000", "1520000")]
        assert avm.compute(tight, Decimal("1000"))["confidence"] == "high"
        assert avm.compute([self.comparable("1500000")], Decimal("1000"))["confidence"] == "low"

    def test_says_what_it_needs(self):
        assert "error" in avm.compute([], Decimal("1000"))
        assert "error" in avm.compute([self.comparable("1500000")], None)

    def test_deviation_from_the_valuers_figure_is_flagged(self):
        result = avm.compute([self.comparable("1500000")], Decimal("1000"), market_value=Decimal("1700000"))
        assert result["workings"]["deviation_pct"] == "13.3"
        assert result["workings"]["deviation_over_threshold"] is True

    def test_a_run_uses_only_ticked_comparables_and_is_stored(self, job, dan):
        add(dan, job, price_aed="1500000")
        unticked = add(dan, job, price_aed="3000000").json()["id"]
        client_for(dan).patch(f"/api/jobs/{job.pk}/evidence/{unticked}/", {"selected": False}, format="json")
        res = client_for(dan).post(f"/api/jobs/{job.pk}/avm/")
        assert res.status_code == 201, res.json()
        assert res.json()["suggested_value"] == "1500000.00"
        run = AVMRun.objects.get()
        assert len(run.inputs["comparable_ids"]) == 1 and run.created_by == dan
        assert run.workings["subject_bua_sqft"] == "1000.00"  # the Valuation tab's BUA
        assert client_for(dan).get(f"/api/jobs/{job.pk}/evidence/").json()["avm"]["id"] == run.id


class TestReport:
    def test_ticked_comparables_fill_the_report_table(self, job, dan):
        add(dan, job)
        add(dan, job, building_name="Unticked")
        JobComparable.objects.filter(comparable__building_name="Unticked").update(selected=False)
        rows = build_context(Job.objects.get(pk=job.pk))["comparables"]
        assert rows == [{
            "district": "Marina Gate, Dubai Marina", "views": "Sea", "floor": "12", "bua_sqft": "1,000",
            "plot_sqft": "—",
            "type": "1 BR Apartment", "price": "1,500,000", "rate": "1,500", "transaction": "Asking Aug-26",
            "building": "Marina Gate", "rate_value": 1500.0,  # for the report's chart
        }]


class TestAvmCheck:
    def _run(self, dan, job, n=3):
        for i in range(n):
            add(dan, job, building_name=f"Tower {i}")
        assert client_for(dan).post(f"/api/jobs/{job.pk}/avm/").status_code in (200, 201)
        return Job.objects.get(pk=job.pk)

    def test_no_run(self, job):
        from apps.evidence.service import avm_check

        check = avm_check(job)
        assert check["run_id"] is None and check["over_threshold"] is False and check["stale"] is False

    def test_ticking_another_comparable_makes_it_stale(self, job, dan):
        from apps.evidence.service import avm_check

        job = self._run(dan, job)
        assert avm_check(job)["stale"] is False
        add(dan, job, building_name="Tower 9")
        check = avm_check(job)
        assert check["stale"] and "The ticked comparables changed since it ran." in check["stale_reasons"]

    def test_changing_the_bua_makes_it_stale(self, job, dan):
        from apps.evidence.service import avm_check

        job = self._run(dan, job)
        job.valuation.bua_sqft = Decimal("1100")
        job.valuation.save()
        check = avm_check(Job.objects.get(pk=job.pk))
        assert "The BUA changed since it ran." in check["stale_reasons"]

    def test_deviation_over_and_within_the_threshold(self, job, dan):
        from apps.evidence.service import avm_check

        job = self._run(dan, job)
        suggested = Decimal(avm_check(job)["suggested_value"])
        over = avm_check(job, market_value=suggested * Decimal("1.133"))
        assert over["over_threshold"] is True and over["deviation_pct"] == "13.3"
        assert avm_check(job, market_value=suggested * Decimal("1.05"))["over_threshold"] is False

    def test_state_includes_the_check(self, job, dan):
        state = client_for(dan).get(f"/api/jobs/{job.pk}/evidence/").json()
        assert state["threshold_pct"] == "10.0" and state["check"]["run_id"] is None
