from django.db import migrations, models
from django.db.models import F

# The fourteen fields that move from Preliminary Check (SummaryData) to the
# Valuation tab (ValuationData): "Fields v3".
MOVED = (
    "interest_valued", "lease_expiry", "acquisition_method", "market_commentary", "ground_elevation",
    "bua_sqm", "bua_sqft", "bua_source", "plot_area_sqm", "plot_area_sqft", "plot_area_source",
    "disclosure", "capacity_of_valuer", "departures",
)

BUA_SOURCE_CHOICES = [
    ('title_deed', 'Title Deed'), ('site_affection_plan', 'Site Affection Plan'),
    ('initial_certificate_of_sale', 'Initial Certificate of Sale'), ('spa', 'SPA'),
    ('initial_contract_of_sale', 'Initial Contract of Sale'),
    ('usufruct_certificate', 'Usufruct Certificate'), ('floor_plan', 'Floor Plan'),
    ('unit_plan', 'Unit Plan'),
]


def _move(apps, src_model, dst_model, src_tab, dst_tab):
    """Copy the moved values from one tab model to the other, and carry the
    report exclusions, reviewer suggestions and tab versions with them.

    Uses historical models and .update(), so it skips the lock checks in
    JobTabData.save and covers issued, locked and soft-deleted jobs too.
    AuditLog history is deliberately left as written: those rows were true
    when they were recorded and the audit trail must not change."""
    Src = apps.get_model("jobs", src_model)
    Dst = apps.get_model("jobs", dst_model)
    Job = apps.get_model("jobs", "Job")
    ReviewerEdit = apps.get_model("jobs", "ReviewerEdit")
    JobTabVersion = apps.get_model("jobs", "JobTabVersion")

    for row in Src.objects.all().iterator():
        Dst.objects.get_or_create(job_id=row.job_id)
        Dst.objects.filter(job_id=row.job_id).update(**{k: getattr(row, k) for k in MOVED})

    old = {f"{src_tab}.{k}": f"{dst_tab}.{k}" for k in MOVED}
    for pk, exclusions in Job._base_manager.values_list("pk", "report_exclusions").iterator():
        exclusions = exclusions or []
        if any(e in old for e in exclusions):
            new = sorted({old.get(e, e) for e in exclusions})
            Job._base_manager.filter(pk=pk).update(report_exclusions=new)

    ReviewerEdit.objects.filter(tab_key=src_tab, field_key__in=MOVED).update(tab_key=dst_tab)
    # Any open screen reloads instead of saving to the old tab.
    JobTabVersion.objects.filter(tab_key__in=["summary", "valuation"]).update(version=F("version") + 1)


def forward(apps, schema_editor):
    _move(apps, "SummaryData", "ValuationData", "summary", "valuation")


def backward(apps, schema_editor):
    _move(apps, "ValuationData", "SummaryData", "valuation", "summary")


class Migration(migrations.Migration):

    dependencies = [
        ('jobs', '0030_mortgage_type'),
    ]

    operations = [
        migrations.AddField(
            model_name='valuationdata', name='interest_valued',
            field=models.CharField(blank=True, max_length=60),
        ),
        migrations.AddField(
            model_name='valuationdata', name='lease_expiry',
            field=models.DateField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='valuationdata', name='acquisition_method',
            field=models.CharField(blank=True, max_length=30),
        ),
        migrations.AddField(
            model_name='valuationdata', name='market_commentary',
            field=models.TextField(blank=True),
        ),
        migrations.AddField(
            model_name='valuationdata', name='ground_elevation',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=8, null=True),
        ),
        migrations.AddField(
            model_name='valuationdata', name='bua_sqm',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=10, null=True),
        ),
        migrations.AddField(
            model_name='valuationdata', name='bua_sqft',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True),
        ),
        migrations.AddField(
            model_name='valuationdata', name='bua_source',
            field=models.CharField(blank=True, choices=BUA_SOURCE_CHOICES, max_length=40),
        ),
        migrations.AddField(
            model_name='valuationdata', name='plot_area_sqm',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=10, null=True),
        ),
        migrations.AddField(
            model_name='valuationdata', name='plot_area_sqft',
            field=models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True),
        ),
        migrations.AddField(
            model_name='valuationdata', name='plot_area_source',
            field=models.CharField(blank=True, max_length=40),
        ),
        migrations.AddField(
            model_name='valuationdata', name='disclosure',
            field=models.TextField(blank=True),
        ),
        migrations.AddField(
            model_name='valuationdata', name='capacity_of_valuer',
            field=models.CharField(choices=[('external', 'External'), ('internal', 'Internal')],
                                   default='external', max_length=20),
        ),
        migrations.AddField(
            model_name='valuationdata', name='departures',
            field=models.TextField(blank=True, default='None'),
        ),
        migrations.RunPython(forward, backward),
    ] + [
        migrations.RemoveField(model_name='summarydata', name=name) for name in MOVED
    ]
