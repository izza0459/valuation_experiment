from rest_framework import serializers

from .models import ChecklistData, InspectionData, Job, LocationData, Property, SummaryData, ValuationData
from .workflow import JobStatus


class PropertySerializer(serializers.ModelSerializer):
    gps_dms = serializers.ReadOnlyField()
    address_as_per_document = serializers.ReadOnlyField()

    class Meta:
        model = Property
        fields = "__all__"


class ChecklistDataSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChecklistData
        exclude = ["id", "job"]


class SummaryDataSerializer(serializers.ModelSerializer):
    class Meta:
        model = SummaryData
        exclude = ["id", "job"]


class InspectionDataSerializer(serializers.ModelSerializer):
    class Meta:
        model = InspectionData
        exclude = ["id", "job"]


class LocationDataSerializer(serializers.ModelSerializer):
    exact_age = serializers.ReadOnlyField()

    class Meta:
        model = LocationData
        exclude = ["id", "job"]


class ValuationDataSerializer(serializers.ModelSerializer):
    forced_sale_value = serializers.ReadOnlyField()
    market_value_rate_per_sqft = serializers.ReadOnlyField()
    market_value_in_words = serializers.ReadOnlyField()

    class Meta:
        model = ValuationData
        exclude = ["id", "job"]


class JobListSerializer(serializers.ModelSerializer):
    """Backs the jobs dashboard table (design brief S1)."""

    # The bank on mortgage work, otherwise the client organisation.
    bank_name = serializers.CharField(source="organisation_name", read_only=True)
    property_label = serializers.CharField(source="property.__str__", read_only=True)
    # Unit · Building · Sub-community · Community, for the one-line list cell.
    location_line = serializers.CharField(source="property.one_line", read_only=True)
    property_type = serializers.CharField(source="summary.property_category", read_only=True, default="")
    valuer_name = serializers.SerializerMethodField()
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    # Status and sub-status for the dashboard: the stage the job is in and
    # the section being worked on (the first one not yet complete).
    progress = serializers.SerializerMethodField()
    # The inspector's list shows when each inspection is booked for.
    inspection_booked_at = serializers.DateTimeField(read_only=True)
    # The valuer's badge: reviewer changes still to accept (PR-01).
    reviewer_changes_to_accept = serializers.SerializerMethodField()
    # When the job entered its current status (time in stage); annotated by
    # the list query, None without it.
    stage_entered_at = serializers.DateTimeField(read_only=True, default=None)

    class Meta:
        model = Job
        fields = [
            "id", "bayut_internal_reference_no", "bank_reference_no", "bank_name",
            "property_label", "location_line", "property_type", "valuer_name", "purpose",
            "status", "status_label", "progress", "version", "is_locked",
            "date_time_request_received", "created_at", "updated_at", "inspection_booked_at",
            "reviewer_changes_to_accept", "stage_entered_at", "hidden",
        ]

    def get_reviewer_changes_to_accept(self, job) -> int:
        return job.reviewer_edits.filter(accepted_at__isnull=True, declined_at__isnull=True).count()

    def get_progress(self, job) -> dict:
        from .tabs import job_progress

        return job_progress(job)

    def get_valuer_name(self, job) -> str:
        valuer = job.valuer or job.registered_valuer
        return str(valuer) if valuer else ""


def lead_checks(job) -> list[dict]:
    """What has been checked on a lead, as Bayut shows TruCheck: each with
    whether it has been done."""
    checklist = getattr(job, "checklist", None)
    slots = set(job.photos.values_list("slot", flat=True))
    title_deed = job.documents.filter(doc_type="title_deed").exists() or (
        "title_deed" in (getattr(getattr(job, "summary", None), "information_provided", None) or [])
    )
    inspected = job.status in {"inspected", "valuation_in_progress", "peer_review", "approved_signed", "issued"}
    return [
        {"key": "dld", "label": "DLD location checked", "ok": bool(checklist and checklist.dld_location_checked)},
        {"key": "title", "label": "Title deed received", "ok": title_deed},
        {"key": "coi", "label": "Conflict check clear", "ok": job.coi_check == "no"},
        {"key": "makani", "label": "Makani photo", "ok": "makani" in slots},
        {"key": "dewa", "label": "DEWA photo", "ok": "dewa" in slots},
        {"key": "inspected", "label": "Inspected", "ok": inspected},
    ]


def return_comment_payload(c) -> dict:
    return {
        "id": c.id, "text": c.text, "by": str(c.by) if c.by else "", "at": c.created_at,
        "reply": c.reply, "replied_by": str(c.replied_by) if c.replied_by else "", "replied_at": c.replied_at,
        "resolved": c.resolved_at is not None,
        "resolved_by": str(c.resolved_by) if c.resolved_by else "", "resolved_at": c.resolved_at,
    }


def _signatory(role: str, label: str, user, signed_at) -> dict:
    profile = getattr(user, "valuer_profile", None) if user else None
    return {
        "role": role, "label": label,
        "name": str(user) if user else "",
        "rera_no": profile.rera_registration_no if profile else "",
        "rics_no": profile.rics_membership_no if profile else "",
        "licence_expiry": profile.rera_licence_expiry if profile else None,
        "licence_valid": bool(profile and profile.is_licence_valid),
        "signed": signed_at is not None,
        "signed_at": signed_at,
    }


class JobDetailSerializer(serializers.ModelSerializer):
    property = PropertySerializer(read_only=True)
    property_label = serializers.CharField(source="property.__str__", read_only=True)
    progress = serializers.SerializerMethodField()
    bank_name = serializers.CharField(source="organisation_name", read_only=True)
    bank_code = serializers.CharField(read_only=True)
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    # Names for the workspace header's assignee avatars (design brief S3).
    assignees = serializers.SerializerMethodField()
    # Conditional fields key off the bank master's rules rather than the
    # bank's name (e.g. the ADIB service charge) — see field_config.py.
    bank_rules = serializers.SerializerMethodField()
    # Per-tab values, server-computed values, completion and edit version,
    # assembled by the same engine the PATCH endpoint uses (see tabs.py).
    tabs = serializers.SerializerMethodField()
    # What this user can do next and what blocks each move; the buttons are
    # drawn from this, so the UI never offers a move the server would refuse.
    available_actions = serializers.SerializerMethodField()
    # The signed-off PDF of an issued job, the revision made from it (if any),
    # and whether this user may make one.
    issued_report = serializers.SerializerMethodField()
    revision = serializers.SerializerMethodField()
    can_revise = serializers.SerializerMethodField()
    # Issuing runs in the background; the screen polls while this is true.
    issue_in_progress = serializers.BooleanField(read_only=True)
    countersigned_by_name = serializers.SerializerMethodField()
    # Review & Send tab: whether this user may send the issued report to the
    # bank, who at the bank it can go to, and where it has been sent.
    can_send_report = serializers.SerializerMethodField()
    bank_contacts = serializers.SerializerMethodField()
    deliveries = serializers.SerializerMethodField()
    # Every call made to book the inspection, newest first (CRM feedback SC-04).
    call_log = serializers.SerializerMethodField()
    avm_check = serializers.SerializerMethodField()
    # Review as a conversation: the reviewer's return comments with the valuer's
    # reply and a resolved state (plain history, never a blocker), and who signs.
    return_comments = serializers.SerializerMethodField()
    can_resolve_return_comments = serializers.SerializerMethodField()
    signatories = serializers.SerializerMethodField()
    # The peer reviewer's wording changes, and whether this user may accept them (PR-01).
    reviewer_edits = serializers.SerializerMethodField()
    can_accept_reviewer_edits = serializers.SerializerMethodField()
    checklist = ChecklistDataSerializer(read_only=True)
    summary = SummaryDataSerializer(read_only=True)
    inspection = InspectionDataSerializer(read_only=True)
    location = LocationDataSerializer(read_only=True)
    valuation = ValuationDataSerializer(read_only=True)

    class Meta:
        model = Job
        fields = "__all__"

    lost = serializers.SerializerMethodField()
    can_mark_lost = serializers.SerializerMethodField()
    coi = serializers.SerializerMethodField()
    # Bayut-style lead card: the location broad to narrow, the checks passed
    # (shown as badges) and the first photo.
    location_path = serializers.ListField(source="property.location_path", read_only=True)
    checks = serializers.SerializerMethodField()
    cover_photo = serializers.SerializerMethodField()
    # Peer-review suggestions (apps.jobs.suggestions), newest first.
    suggestions = serializers.SerializerMethodField()
    can_decide_suggestions = serializers.SerializerMethodField()
    can_reassign = serializers.SerializerMethodField()

    def get_checks(self, job) -> list:
        return lead_checks(job)

    def get_cover_photo(self, job):
        photo = job.photos.filter(slot="general").order_by("order", "pk").first()
        return f"/api/jobs/{job.pk}/photos/{photo.pk}/thumb/" if photo else None

    def get_suggestions(self, job) -> list:
        from .suggestions import describe

        return [describe(e) for e in job.reviewer_edits.select_related("by", "accepted_by", "declined_by")]

    def get_can_decide_suggestions(self, job) -> bool:
        from .suggestions import may_decide

        return may_decide(self.context["request"].user, job)

    def get_can_reassign(self, job) -> bool:
        from .assign import may_reassign

        return may_reassign(self.context["request"].user, job)

    def get_progress(self, job) -> dict:
        from .tabs import job_progress

        return job_progress(job)

    def get_lost(self, job):
        if job.status != "lost":
            return None
        from .lost import reason_label
        from .tabs import STAGE_FOR_STATUS, STAGE_LABELS

        return {"reason": reason_label(job.lost_reason), "note": job.lost_note,
                "stage": STAGE_LABELS[STAGE_FOR_STATUS.get(job.lost_from_status, "setup")],
                "by": str(job.lost_by) if job.lost_by_id else "", "at": job.lost_at}

    def get_can_mark_lost(self, job) -> bool:
        from .lost import may_mark_lost

        return may_mark_lost(self.context["request"].user, job)

    def get_coi(self, job) -> dict:
        """The conflict-of-interest check (CRM feedback LG-01): earlier
        instructions for this property or applicant, and who confirmed it."""
        return {
            "matches": [
                {"id": m.pk, "ref": m.bayut_internal_reference_no, "why": why, "property": str(m.property),
                 "status": m.get_status_display(), "created_at": m.created_at}
                for m, why in job.coi_matches()
            ],
            "result": job.coi_check,
            "confirmed_by": str(job.coi_confirmed_by) if job.coi_confirmed_by_id else "",
            "confirmed_at": job.coi_confirmed_at,
        }

    def get_reviewer_edits(self, job) -> list:
        return [
            {"id": e.id, "tab": e.tab_key, "field": e.field_key, "label": e.label, "old": e.old_value,
             "new": e.new_value, "by": str(e.by) if e.by else "", "at": e.at,
             "accepted_by": str(e.accepted_by) if e.accepted_by else "", "accepted_at": e.accepted_at}
            for e in job.reviewer_edits.select_related("by", "accepted_by")
        ]

    def get_can_accept_reviewer_edits(self, job) -> bool:
        from apps.accounts.permissions import is_platform_admin, roles_on_job

        user = self.context["request"].user
        return is_platform_admin(user) or "valuer" in roles_on_job(user, job)

    def get_return_comments(self, job) -> list:
        return [
            return_comment_payload(c)
            for c in job.return_comments.select_related("by", "replied_by", "resolved_by")
        ]

    def get_can_resolve_return_comments(self, job) -> bool:
        from apps.accounts.models import Role

        from .transitions import held_roles

        return job.status == JobStatus.PEER_REVIEW and Role.PEER_REVIEWER in held_roles(
            self.context["request"].user, job
        )

    def get_signatories(self, job) -> list:
        sent = job.transitions.filter(to_status=JobStatus.PEER_REVIEW).order_by("-created_at", "-id").first()
        return [
            _signatory("signing_valuer", "Signing valuer", job.registered_valuer, sent.created_at if sent else None),
            _signatory(
                "second_signature", "Second signature (peer reviewer)",
                job.counter_signatory or job.peer_reviewer, job.countersigned_at,
            ),
        ]

    def get_avm_check(self, job) -> dict:
        from apps.evidence.service import avm_check

        return avm_check(job)

    def get_call_log(self, job) -> list:
        return [
            {"id": c.id, "status": c.status, "status_label": c.get_status_display(), "remark": c.remark,
             "booked_for": c.booked_for, "call_back_at": c.call_back_at,
             "by": str(c.by) if c.by else "", "at": c.at}
            for c in job.call_attempts.select_related("by")
        ]

    def get_bank_rules(self, job) -> dict:
        return (job.bank.rules if job.bank_id else None) or {}

    def get_tabs(self, job) -> dict:
        from .tabs import job_tab_state

        return job_tab_state(job, self.context["request"].user)

    def get_available_actions(self, job) -> list:
        from .transitions import available_actions

        return available_actions(job, self.context["request"].user)

    def get_can_send_report(self, job) -> bool:
        from apps.reports.delivery import may_send

        return job.is_locked and may_send(self.context["request"].user, job)

    def get_bank_contacts(self, job) -> list:
        from apps.reports.delivery import bank_contacts

        return bank_contacts(job)

    def get_deliveries(self, job) -> list:
        from apps.reports.delivery import describe_delivery

        return [describe_delivery(d) for d in job.deliveries.select_related("job", "report_version", "requested_by")]

    def get_countersigned_by_name(self, job):
        return str(job.countersigned_by) if job.countersigned_by_id else None

    def get_issued_report(self, job):
        version = job.report_versions.filter(issued_at__isnull=False).order_by("-issued_at").first()
        if version is None:
            return None
        return {
            "id": version.id, "issued_at": version.issued_at,
            "filename": f"{job.file_stem}.pdf", "job_version": version.job_version,
        }

    def get_revision(self, job):
        revision = job.reissues.order_by("-version").first()
        if revision is None:
            return None
        return {"id": revision.id, "reference": revision.bayut_internal_reference_no, "version": revision.version}

    def get_can_revise(self, job) -> bool:
        from apps.accounts.permissions import is_platform_admin

        return job.is_locked and is_platform_admin(self.context["request"].user) and not job.reissues.exists()

    def get_assignees(self, job) -> list:
        from apps.accounts.permissions import JOB_ROLE_FIELDS

        seen, people = set(), []
        for role, field in JOB_ROLE_FIELDS.items():
            user = getattr(job, field, None)
            if user is None:
                continue
            if user.id in seen:
                # One person commonly holds several roles on a job.
                next(p for p in people if p["id"] == user.id)["roles"].append(role)
                continue
            seen.add(user.id)
            people.append({"id": user.id, "name": str(user), "email": user.email, "roles": [role]})
        return people
