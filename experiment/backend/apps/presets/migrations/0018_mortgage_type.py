from django.db import migrations

TYPES = [("new", "New"), ("refinance", "Re-Finance")]


def apply(apps, schema_editor):
    """Whether a mortgage is new or a refinance. Only this list: the rest may
    have been edited in Admin."""
    PresetOption = apps.get_model("presets", "PresetOption")
    for order, (value, label) in enumerate(TYPES):
        PresetOption.objects.get_or_create(field_key="mortgage_type", value=value,
                                           defaults={"label": label, "order": order, "active": True})


class Migration(migrations.Migration):

    dependencies = [
        ("presets", "0017_valuation_commentary"),
    ]

    operations = [migrations.RunPython(apply, migrations.RunPython.noop)]
