"""Creating a job from the New instruction screen (design brief S2)."""
import pytest
from django.core.management import call_command
from rest_framework.test import APIClient

from apps.accounts.models import Role, User
from apps.audit.models import AuditLog
from apps.banks.models import Bank
from apps.jobs.models import Job, Property
from apps.jobs.workflow import JobStatus

pytestmark = pytest.mark.django_db


def make_user(name, roles=None, **kwargs):
    return User.objects.create(username=name, email=f"{name}@example.com", first_name=name.title(),
                               roles=roles or [], **kwargs)


@pytest.fixture(autouse=True)
def presets():
    call_command("seed_presets")


@pytest.fixture
def admin():
    return make_user("boss", roles=[Role.ADMIN])


@pytest.fixture
def bank():
    return Bank.objects.create(name="Test Bank", billing_address="1 Bank St", sla_signed=True)


def create(user, values):
    client = APIClient()
    client.force_authenticate(user)
    return client.post("/api/jobs/", {"values": values}, format="json")


class TestBankDocuments:
    """New instruction uploads the bank's instruction / validation documents
    as soon as the lead exists, by whoever took it in."""

    @pytest.mark.parametrize("role", [Role.ADMIN, Role.OPS])
    def test_the_creator_can_add_the_banks_document(self, bank, role, tmp_path, settings):
        from apps.media_files.models import Document
        from apps.media_files.tests.helpers import pdf_bytes, upload_file

        settings.MEDIA_ROOT = tmp_path
        user = make_user(f"taker-{role}", roles=[role])
        job_id = create(user, {"bank": bank.pk, "applicant_name": "A. Applicant"}).json()["id"]
        client = APIClient()
        client.force_authenticate(user)
        res = client.post(f"/api/jobs/{job_id}/documents/",
                          {"files": [upload_file("instruction.pdf", pdf_bytes())], "doc_type": "bank_instruction"},
                          format="multipart")
        assert res.status_code == 201, res.json()
        assert list(Document.objects.filter(job_id=job_id).values_list("doc_type", flat=True)) == ["bank_instruction"]

    def test_each_document_keeps_its_type_and_caption(self, bank, tmp_path, settings):
        from apps.media_files.models import Document
        from apps.media_files.tests.helpers import pdf_bytes, upload_file

        settings.MEDIA_ROOT = tmp_path
        user = make_user("taker", roles=[Role.ADMIN])
        job_id = create(user, {"bank": bank.pk, "applicant_name": "A. Applicant"}).json()["id"]
        client = APIClient()
        client.force_authenticate(user)
        res = client.post(f"/api/jobs/{job_id}/documents/",
                          {"files": [upload_file("deed.pdf", pdf_bytes())], "doc_type": "title_deed",
                           "caption": "Title deed from the bank's email"}, format="multipart")
        assert res.status_code == 201, res.json()
        assert Document.objects.values_list("doc_type", "caption").get() == (
            "title_deed", "Title deed from the bank's email")


class TestContactRole:
    def test_who_the_contact_is_reaches_scheduling(self, admin, bank):
        res = create(admin, {"bank": bank.pk, "applicant_name": "A. Applicant", "contact_name": "R. Owner",
                             "contact_role": "owner", "contact_number": "0501234567"})
        assert res.status_code == 201, res.json()
        job = Job.objects.get(pk=res.json()["id"])
        assert (job.contact_role, job.contact_role_label, job.contact_number) == ("owner", "Owner", "+971 50 123 4567")

    def test_an_unknown_role_is_refused(self, admin, bank):
        res = create(admin, {"bank": bank.pk, "applicant_name": "A. Applicant", "contact_role": "cousin"})
        assert res.status_code == 400 and "contact_role" in res.json()["errors"]


class TestCreate:
    def test_the_bank_reference_is_the_jobs_own(self, admin, bank):
        """Unique to each job: never filled in from the bank."""
        bank.code = "TB-VAL"
        bank.save()
        res = create(admin, {"bank": bank.pk, "applicant_name": "A. Applicant"})
        assert Job.objects.get(pk=res.json()["id"]).bank_reference_no == ""
        res = create(admin, {"bank": bank.pk, "bank_reference_no": "REQ-77", "applicant_name": "A. Applicant"})
        assert Job.objects.get(pk=res.json()["id"]).bank_reference_no == "REQ-77"

    def test_the_date_of_instruction_starts_as_today(self, admin, bank):
        import datetime

        from django.utils import timezone

        job = Job.objects.get(pk=create(admin, {"bank": bank.pk}).json()["id"])
        assert job.date_of_instruction == timezone.localdate()
        res = create(admin, {"bank": bank.pk, "date_of_instruction": "2026-10-01"})
        assert Job.objects.get(pk=res.json()["id"]).date_of_instruction == datetime.date(2026, 10, 1)

    def test_ops_can_fill_in_the_whole_form_then_only_setup(self, bank):
        """Regression: the form's team and category fields sit on Inspection
        tabs, which ops can't edit, so creating a job failed for ops."""
        ops, val = make_user("olga", roles=[Role.OPS]), make_user("val", roles=[Role.VALUER])
        res = create(ops, {"bank": bank.pk, "applicant_name": "A. Applicant", "property_category": "apartment",
                           "valuer": val.pk, "inspected_by": val.pk})
        assert res.status_code == 201, res.json()
        job = Job.objects.get(pk=res.json()["id"])
        assert (job.valuer, job.summary.property_category) == (val, "apartment")
        client = APIClient()
        client.force_authenticate(ops)
        tabs = client.get(f"/api/jobs/{job.pk}/").json()["tabs"]
        assert tabs["instructions"]["can_edit"] and tabs["address"]["can_edit"]
        assert not tabs["summary"]["can_edit"] and not tabs["checklist"]["can_edit"]
        assert tabs["summary"]["read_only_code"] == "forbidden"

    def test_ops_see_every_job_but_set_up_only_their_own(self, admin, bank):
        job = Job.objects.get(pk=create(admin, {"bank": bank.pk, "applicant_name": "A"}).json()["id"])
        other_ops = make_user("oscar", roles=[Role.OPS])
        client = APIClient()
        client.force_authenticate(other_ops)
        body = client.get(f"/api/jobs/{job.pk}/").json()
        assert body["tabs"]["address"]["can_edit"] is False
        Job.objects.filter(pk=job.pk).update(admin_user=other_ops)
        assert client.get(f"/api/jobs/{job.pk}/").json()["tabs"]["address"]["can_edit"] is True

    def test_creates_a_job_with_its_property_and_tab_rows(self, admin, bank):
        res = create(admin, {"bank": bank.pk, "bank_reference_no": "DIB-1", "unit_number": "312",
                             "building_name": "Rukan Residences", "applicant_name": "A. Applicant"})
        assert res.status_code == 201, res.json()
        job = Job.objects.get(pk=res.json()["id"])
        assert job.bayut_internal_reference_no == res.json()["bayut_internal_reference_no"]
        # It waits in Setup (instruction received) until Next is pressed.
        assert job.status == JobStatus.INSTRUCTION_RECEIVED
        assert (job.bank_reference_no, job.property.unit_number, job.property.applicant_name) == (
            "DIB-1", "312", "A. Applicant")
        assert job.summary and job.inspection and job.location and job.valuation and job.checklist

    def test_the_creator_becomes_the_jobs_admin(self, admin, bank):
        job = Job.objects.get(pk=create(admin, {"bank": bank.pk}).json()["id"])
        assert job.admin_user == admin

    def test_assigns_the_team(self, admin, bank):
        val, ines, pat = (make_user(n) for n in ("val", "ines", "pat"))
        res = create(admin, {"bank": bank.pk, "valuer": val.pk, "registered_valuer": val.pk,
                             "inspected_by": ines.pk, "peer_reviewer": pat.pk})
        job = Job.objects.get(pk=res.json()["id"])
        assert (job.valuer, job.registered_valuer, job.inspected_by, job.peer_reviewer) == (val, val, ines, pat)
        # The reviewer's sign-off is the second signature; nobody is asked for it separately.
        assert "counter_signatory" in create(admin, {"bank": bank.pk, "counter_signatory": pat.pk}).json()["errors"]

    def test_property_category_goes_to_the_summary(self, admin, bank):
        job = Job.objects.get(pk=create(admin, {"bank": bank.pk, "property_category": "villa"}).json()["id"])
        assert job.summary.property_category == "villa"

    def test_billing_address_comes_from_a_bank_with_a_signed_sla(self, admin, bank):
        job = Job.objects.get(pk=create(admin, {"bank": bank.pk}).json()["id"])
        assert job.billing_address == "1 Bank St"

    def test_not_from_a_bank_without_one(self, admin):
        unsigned = Bank.objects.create(name="NoSLA", billing_address="2 St", sla_signed=False)
        job = Job.objects.get(pk=create(admin, {"bank": unsigned.pk}).json()["id"])
        assert job.billing_address == ""

    def test_references_are_sequential(self, admin, bank):
        first = create(admin, {"bank": bank.pk}).json()["bayut_internal_reference_no"]
        second = create(admin, {"bank": bank.pk}).json()["bayut_internal_reference_no"]
        assert int(second[-5:]) == int(first[-5:]) + 1

    def test_the_new_jobs_changes_are_audited_to_the_creator(self, admin, bank):
        job = Job.objects.get(pk=create(admin, {"bank": bank.pk, "unit_number": "9"}).json()["id"])
        entry = AuditLog.objects.get(job=job, model_name="Property", field_name="unit_number")
        assert entry.changed_by == admin


    def test_anyone_signed_in_may_create(self, bank):
        inspector = make_user("ines", roles=[Role.INSPECTOR])
        assert create(inspector, {"bank": bank.pk}).status_code == 201

    def test_a_valuer_who_takes_it_in_values_it_and_carries_on(self, bank):
        val = make_user("val", roles=[Role.VALUER])
        job = Job.objects.get(pk=create(val, {"bank": bank.pk}).json()["id"])
        assert (job.valuer, job.registered_valuer) == (val, val)
        client = APIClient()
        client.force_authenticate(val)
        tabs = client.get(f"/api/jobs/{job.pk}/").json()["tabs"]
        assert tabs["summary"]["can_edit"] and tabs["valuation"]["can_edit"]

    def test_unless_the_form_names_another_valuer(self, bank):
        val, other = make_user("val", roles=[Role.VALUER]), make_user("vera", roles=[Role.VALUER])
        job = Job.objects.get(pk=create(val, {"bank": bank.pk, "valuer": other.pk}).json()["id"])
        assert job.valuer == other


class TestRefusals:

    def test_anonymous_is_refused(self, bank):
        res = APIClient().post("/api/jobs/", {"values": {"bank": bank.pk}}, format="json")
        assert res.status_code in (401, 403)

    @pytest.mark.parametrize("values,expected", [
        ({}, "Choose the client bank."),
        ({"bank": None}, "Choose the client bank."),
        ({"bank": 9999}, "No such bank."),
        ({"bank": "1"}, "No such bank."),
    ])
    def test_a_bank_is_required(self, admin, values, expected):
        res = create(admin, values)
        assert res.status_code == 400 and res.json()["errors"]["bank"] == expected

    def test_an_inactive_bank_is_refused(self, admin):
        gone = Bank.objects.create(name="Gone", active=False)
        assert create(admin, {"bank": gone.pk}).json()["errors"]["bank"] == "No such bank."

    def test_only_intake_fields_may_be_set(self, admin, bank):
        res = create(admin, {"bank": bank.pk, "market_value": "1", "status": "issued", "is_locked": True})
        assert res.status_code == 400
        assert set(res.json()["errors"]) == {"market_value", "status", "is_locked"}

    def test_errors_from_every_tab_are_reported_together(self, admin, bank):
        res = create(admin, {"bank": bank.pk, "latitude": "999", "property_category": "spaceship",
                             "valuer": 9999})
        assert res.status_code == 400
        assert set(res.json()["errors"]) == {"latitude", "property_category", "valuer"}

    def test_a_rejected_value_leaves_nothing_behind(self, admin, bank):
        jobs, properties = Job.all_objects.count(), Property.all_objects.count()
        assert create(admin, {"bank": bank.pk, "unit_number": "5", "latitude": "999"}).status_code == 400
        assert (Job.all_objects.count(), Property.all_objects.count()) == (jobs, properties)

    def test_values_must_be_an_object(self, admin):
        client = APIClient()
        client.force_authenticate(admin)
        assert client.post("/api/jobs/", {"values": ["x"]}, format="json").status_code == 400
        assert client.post("/api/jobs/", {}, format="json").status_code == 400


class TestReferenceNumbers:
    def test_references_are_plain_numbers_counting_up(self, admin, bank):
        refs = [Job.objects.get(pk=create(admin, {"bank": bank.pk, "applicant_name": "A"}).json()["id"])
                .bayut_internal_reference_no for _ in range(2)]
        assert all(len(r) == 5 and r.isdigit() for r in refs)
        assert int(refs[1]) == int(refs[0]) + 1


class TestTitleDocumentAtIntake:
    def test_the_title_document_and_its_numbers_can_be_given(self, admin, bank):
        res = create(admin, {
            "bank": bank.pk, "title_doc_type": "title_deed", "title_deed_no": "TD-1",
            "title_doc_property_no": "P1", "title_doc_plot_no": "L2", "title_doc_municipality_no": "M3",
            "title_doc_building_no": "B4", "property_category": "apartment"})
        assert res.status_code == 201, res.json()
        job = Job.objects.get(pk=res.json()["id"])
        p = job.property
        assert (p.title_doc_type, p.title_deed_no, p.title_doc_property_no, p.title_doc_plot_no,
                p.title_doc_municipality_no, p.title_doc_building_no) == ("title_deed", "TD-1", "P1", "L2", "M3", "B4")
        assert job.summary.property_category == "apartment"

    def test_an_oqood_and_its_number(self, admin, bank):
        res = create(admin, {"bank": bank.pk, "title_doc_type": "oqood", "oqood_no": "OQ-9"})
        assert res.status_code == 201, res.json()
        p = Job.objects.get(pk=res.json()["id"]).property
        assert (p.title_doc_type, p.oqood_no) == ("oqood", "OQ-9")

    def test_an_unknown_title_document_type_is_refused(self, admin, bank):
        before = Job.objects.count()
        res = create(admin, {"bank": bank.pk, "title_doc_type": "napkin"})
        assert res.status_code == 400
        assert "title_doc_type" in res.json()["errors"]
        assert Job.objects.count() == before

    def test_options_list_document_types(self, admin):
        client = APIClient()
        client.force_authenticate(admin)
        body = client.get("/api/options/").json()
        assert "oqood" in [o["value"] for o in body["document_type"]]
        assert "oqood" in [o["value"] for o in body["title_doc_type"]]


class TestRegisteredValuerOnInstructions:
    def test_a_valuer_creating_the_job_is_the_default_signing_valuer(self, bank, presets):
        val = make_user("val", [Role.VALUER])
        res = create(val, {"bank": bank.pk})
        assert res.status_code == 201, res.json()
        assert Job.objects.get().registered_valuer == val
