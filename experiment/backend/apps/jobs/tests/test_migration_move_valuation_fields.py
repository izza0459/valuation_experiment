"""Migration 0031 moves fourteen fields from Preliminary Check to Valuation.
It must carry every job's values (issued and locked ones too), the report
exclusions and open reviewer suggestions, bump the tab versions, and reverse."""
import datetime
from decimal import Decimal

import pytest
from django.db import connection
from django.db.migrations.executor import MigrationExecutor

from apps.banks.models import Bank
from apps.jobs.models import Job, Property
from apps.reports.context import build_context
from apps.reports.render import choose_template, render_html

BEFORE = [("jobs", "0030_mortgage_type")]

MOVED_VALUES = {
    "interest_valued": "international_long_leasehold",
    "lease_expiry": datetime.date(2120, 1, 1),
    "acquisition_method": "purchased",
    "market_commentary": "Prices held.",
    "ground_elevation": Decimal("12"),
    "bua_sqm": Decimal("48.22"),
    "bua_sqft": Decimal("519.04"),
    "bua_source": "spa",
    "plot_area_sqm": Decimal("418"),
    "plot_area_sqft": Decimal("4499.31"),
    "plot_area_source": "title_deed",
    "disclosure": "No conflicts.",
    "capacity_of_valuer": "internal",
    "departures": "None",
}


def make_job(name):
    return Job.objects.create(
        bank=Bank.objects.create(name=f"Bank {name}"),
        property=Property.objects.create(unit_number="1", building_name=f"Tower {name}", community_name="JVC"),
    )


@pytest.mark.django_db(transaction=True, serialized_rollback=True)
def test_the_fields_move_forward_and_back():
    job, locked = make_job("A"), make_job("B")
    executor = MigrationExecutor(connection)
    leaves = executor.loader.graph.leaf_nodes()
    executor.migrate(BEFORE)
    executor.loader.build_graph()
    old = executor.loader.project_state(BEFORE).apps
    OldSummary = old.get_model("jobs", "SummaryData")
    OldJob, OldEdit, OldVersion = (old.get_model("jobs", n) for n in ("Job", "ReviewerEdit", "JobTabVersion"))

    OldSummary.objects.filter(job_id=job.pk).update(property_category="apartment", **MOVED_VALUES)
    OldSummary.objects.filter(job_id=locked.pk).update(bua_sqm=Decimal("10"), bua_sqft=Decimal("107.64"))
    OldJob._base_manager.filter(pk=job.pk).update(
        report_exclusions=["summary.bua_sqft", "summary.departures", "inspection.roof"])
    OldJob._base_manager.filter(pk=locked.pk).update(is_locked=True)
    OldEdit.objects.create(job_id=job.pk, tab_key="summary", field_key="bua_sqm", label="BUA (sqm)", new_value="50")
    OldEdit.objects.create(job_id=job.pk, tab_key="summary", field_key="makani_number", label="Makani", new_value="1")
    OldVersion.objects.create(job_id=job.pk, tab_key="summary", version=3)
    OldVersion.objects.create(job_id=job.pk, tab_key="valuation", version=0)

    executor = MigrationExecutor(connection)
    executor.migrate(leaves)

    job, locked = Job.objects.get(pk=job.pk), Job.objects.get(pk=locked.pk)
    for key, value in MOVED_VALUES.items():
        assert getattr(job.valuation, key) == value, key
    assert locked.is_locked and locked.valuation.bua_sqm == Decimal("10")
    assert job.report_exclusions == ["inspection.roof", "valuation.bua_sqft", "valuation.departures"]
    edits = {e.field_key: e.tab_key for e in job.reviewer_edits.all()}
    assert edits == {"bua_sqm": "valuation", "makani_number": "summary"}
    versions = {v.tab_key: v.version for v in job.tab_versions.all()}
    assert versions == {"summary": 4, "valuation": 1}
    assert not hasattr(job.summary, "bua_sqm")

    # The report still prints them. The moved exclusion still hides the BUA of
    # the first job; the locked job (no exclusions) prints its BUA.
    ctx = build_context(job)
    details = {r["label"]: r["value"] for r in ctx["property_details"]}
    assert "Built-up area" not in details and "Lease expiry" in details
    assert "No conflicts." in render_html(choose_template(job), ctx)
    locked_ctx = build_context(locked)
    assert "Built-up area" in {r["label"]: r["value"] for r in locked_ctx["property_details"]}
    assert render_html(choose_template(locked), locked_ctx)

    # And it reverses.
    executor = MigrationExecutor(connection)
    executor.migrate(BEFORE)
    executor.loader.build_graph()
    old = executor.loader.project_state(BEFORE).apps
    row = old.get_model("jobs", "SummaryData").objects.get(job_id=job.pk)
    for key, value in MOVED_VALUES.items():
        assert getattr(row, key) == value, key
    assert old.get_model("jobs", "Job")._base_manager.get(pk=job.pk).report_exclusions == [
        "inspection.roof", "summary.bua_sqft", "summary.departures"]
    old_edits = {e.field_key: e.tab_key for e in old.get_model("jobs", "ReviewerEdit").objects.filter(job_id=job.pk)}
    assert old_edits == {"bua_sqm": "summary", "makani_number": "summary"}
    assert old.get_model("jobs", "SummaryData").objects.get(job_id=locked.pk).bua_sqm == Decimal("10")

    executor = MigrationExecutor(connection)
    executor.migrate(executor.loader.graph.leaf_nodes())
