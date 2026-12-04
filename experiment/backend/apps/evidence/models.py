from django.conf import settings
from django.db import models

from apps.jobs.models import Job
from apps.jobs.workflow import JobLockedError


def _refuse_if_locked(job_ids, what):
    """Evidence is part of what an issued report rests on, so it is frozen
    with the job (CLAUDE.md §3: on issue the job is locked)."""
    locked = list(
        Job.all_objects.filter(pk__in=set(job_ids), is_locked=True)
        .values_list("bayut_internal_reference_no", flat=True)
    )
    if locked:
        raise JobLockedError(
            f"{what} belongs to issued job {', '.join(locked)} and cannot be changed. Create a revision instead."
        )


class JobEvidenceQuerySet(models.QuerySet):
    """Bulk writes skip `save()`/`delete()`, so they check the lock too."""

    def delete(self):
        _refuse_if_locked(self.values_list("job_id", flat=True), self.model.__name__)
        return super().delete()

    def update(self, **kwargs):
        _refuse_if_locked(self.values_list("job_id", flat=True), self.model.__name__)
        return super().update(**kwargs)


class JobEvidence(models.Model):
    """Base for evidence rows owned by one job."""

    objects = JobEvidenceQuerySet.as_manager()

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        ids = [self.job_id]
        if self.pk:  # moving a row off a locked job is a change to that job too
            ids += type(self).objects.filter(pk=self.pk).values_list("job_id", flat=True)
        _refuse_if_locked(ids, type(self).__name__)
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        _refuse_if_locked([self.job_id], type(self).__name__)
        return super().delete(*args, **kwargs)


class Comparable(models.Model):
    """One internal schema for every evidence source (CLAUDE.md §6).
    New sources (DLD, Bayut, Property Monitor) are just connectors that
    write rows here with their own `source` + `source_ref`."""

    # Where the evidence comes from. A valuer entering one by hand picks the
    # source; connectors (DLD, Bayut, Property Monitor) will write the same rows.
    SOURCE_CHOICES = [
        ("dld", "DLD transaction"),
        ("bayut", "Bayut"),
        ("property_finder", "Property Finder"),
        ("property_monitor", "Property Monitor"),
        ("agent", "Agent / broker"),
        ("other", "Other"),
        ("manual", "Manual"),
        ("csv", "CSV/Excel upload"),
    ]
    ENTRY_SOURCES = ["dld", "bayut", "property_finder", "property_monitor", "agent", "other"]
    # Printed on the report's evidence table (CRM feedback VL-08).
    STATUS_CHOICES = [
        ("sold", "Sold"), ("sold_primary", "Sold – Primary"), ("under_offer", "Under Offer"),
        ("mou_signed", "MOU Signed"), ("asking", "Asking"), ("asking_good_interest", "Asking – Good Interest"),
        ("asking_no_interest", "Asking – No Interest"),
    ]

    source = models.CharField(max_length=20, choices=SOURCE_CHOICES)
    source_ref = models.CharField(max_length=255, blank=True, help_text="External id/url for traceability.")
    pulled_at = models.DateTimeField(auto_now_add=True)

    community_name = models.CharField(max_length=255, blank=True)
    building_name = models.CharField(max_length=255, blank=True)
    property_type = models.CharField(max_length=60, blank=True)
    beds = models.PositiveSmallIntegerField(null=True, blank=True)
    floor = models.CharField(max_length=50, blank=True)
    view = models.CharField(max_length=100, blank=True)
    # Areas are entered in sqm, as on the job; sqft follows (used for the rate).
    bua_sqm = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    bua_sqft = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    # Villas, custom villas and townhouses are compared on their plot too (QA #18).
    plot_area_sqm = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    plot_area_sqft = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    price_aed = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    transaction_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default="asking")
    raw_data = models.JSONField(default=dict, blank=True, help_text="Original payload from the source connector.")
    link = models.URLField(max_length=1000, blank=True, help_text="The listing or record this came from.")
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)

    class Meta:
        ordering = ["-transaction_date"]

    def save(self, *args, **kwargs):
        """A comparable cited by an issued report is part of what was signed,
        like its property's address: it can't be edited afterwards."""
        if self.pk:
            _refuse_if_locked(self.job_links.values_list("job_id", flat=True), "This comparable")
        self.bua_sqm, self.bua_sqft = _pair(self.bua_sqm, self.bua_sqft)
        self.plot_area_sqm, self.plot_area_sqft = _pair(self.plot_area_sqm, self.plot_area_sqft)
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.get_source_display()} comparable: {self.community_name} {self.bua_sqft}sqft"

    @property
    def price_per_sqft(self):
        if not self.price_aed or not self.bua_sqft:
            return None
        return self.price_aed / self.bua_sqft


def _pair(sqm, sqft):
    """sqm is the input; sqft follows. A connector that only knows sqft (DLD,
    an old record) gets its sqm worked out instead."""
    from decimal import ROUND_HALF_UP, Decimal

    rate = Decimal(str(settings.SQFT_PER_SQM))
    if sqm not in (None, ""):
        sqm = Decimal(sqm)
        # The sqft it was worked out from stays, so re-saving doesn't drift it.
        if sqft not in (None, "") and abs(Decimal(sqft) / rate - sqm) < Decimal("0.005"):
            return sqm, Decimal(sqft)
        return sqm, (sqm * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if sqft not in (None, ""):
        sqft = Decimal(sqft)
        return (sqft / rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), sqft
    return None, None


class JobComparable(JobEvidence):
    """Which comparables a valuer ticked for a given job, and their order
    in the report's comparables table (CLAUDE.md §6)."""

    job = models.ForeignKey(Job, on_delete=models.CASCADE, related_name="job_comparables")
    comparable = models.ForeignKey(Comparable, on_delete=models.PROTECT, related_name="job_links")
    selected = models.BooleanField(default=True)
    order = models.PositiveIntegerField(default=0)

    class Meta(JobEvidence.Meta):
        abstract = False
        unique_together = [("job", "comparable")]
        ordering = ["order"]

    def __str__(self):
        return f"JobComparable<{self.job}:{self.comparable}>"


class AVMRun(JobEvidence):
    """One record per AVM execution, stored per job version so past runs
    stay auditable even after the valuer overrides the value (CLAUDE.md §6)."""

    CONFIDENCE_CHOICES = [("high", "High"), ("medium", "Medium"), ("low", "Low")]

    job = models.ForeignKey(Job, on_delete=models.CASCADE, related_name="avm_runs")
    job_version = models.PositiveIntegerField()
    inputs = models.JSONField(default=dict, help_text="Selected comparable ids + adjustment config used.")
    suggested_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    low_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    high_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    aed_per_sqft = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    confidence = models.CharField(max_length=10, choices=CONFIDENCE_CHOICES, blank=True)
    workings = models.JSONField(default=dict, help_text="Show-your-work breakdown for the UI/report.")
    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)

    # Unused: the reason is recorded on the Valuation tab
    # (ValuationData.avm_deviation_reason), saved through patch_tab.
    final_value_deviation_reason = models.TextField(
        blank=True,
        help_text="Required when the valuer's final value deviates from this run by more than "
                   "settings.AVM_DEVIATION_THRESHOLD_PCT.",
    )

    class Meta(JobEvidence.Meta):
        abstract = False
        ordering = ["-created_at"]

    def __str__(self):
        return f"AVMRun<{self.job} v{self.job_version} @ {self.created_at:%Y-%m-%d}>"

    def deviation_pct(self, final_value):
        if not self.suggested_value or final_value is None:
            return None
        return abs(final_value - self.suggested_value) / self.suggested_value * 100


class DldTransaction(models.Model):
    """One registered sale from DLD's open data (CLAUDE.md §6: "DLD open data
    imported into our own table"). Loaded by `manage.py import_dld` (on
    deploy, from the file shipped in backend/data/dld) and searched locally; a
    sale a valuer picks becomes a `Comparable` with source "dld"."""

    transaction_number = models.CharField(max_length=60, unique=True)
    date = models.DateField(db_index=True)
    procedure = models.CharField(max_length=120, blank=True)
    is_offplan = models.BooleanField(null=True)
    usage = models.CharField(max_length=60, blank=True)
    area_name = models.CharField(max_length=120, blank=True, db_index=True, help_text="DLD area, e.g. Marsa Dubai.")
    master_project = models.CharField(max_length=200, blank=True)
    project_name = models.CharField(max_length=200, blank=True)
    building_name = models.CharField(max_length=200, blank=True)
    property_type = models.CharField(max_length=60, blank=True, help_text="Unit, Villa, Land, Building.")
    property_sub_type = models.CharField(max_length=60, blank=True, help_text="Flat, Villa, Office, Shop ...")
    rooms = models.CharField(max_length=40, blank=True, help_text='As DLD writes it, e.g. "1 B/R", "Studio".')
    beds = models.PositiveSmallIntegerField(null=True, blank=True, help_text="0 for a studio.")
    size_sqm = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    price_aed = models.DecimalField(max_digits=16, decimal_places=2)
    imported_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date"]

    def __str__(self):
        return f"DLD {self.transaction_number}: {self.project_name or self.area_name} AED {self.price_aed}"
