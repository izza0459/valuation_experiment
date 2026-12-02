"""Occupancy Title (floor) becomes free text with the presets as suggestions, so
any floor can be entered (23rd, 41st...). Free-text fields store the label
itself, so existing values stored as preset keys ("ground", "upper_level") are
turned into their labels ("Ground", "Upper level"); the reverse turns labels
that match a preset back into its key."""

from django.db import migrations


def _presets(apps):
    PresetOption = apps.get_model("presets", "PresetOption")
    return {p.value: p.label for p in PresetOption.objects.filter(field_key="occupancy_title")}


def forward(apps, schema_editor):
    InspectionData = apps.get_model("jobs", "InspectionData")
    by_key = _presets(apps)
    for key, label in by_key.items():
        if key and key != label:
            InspectionData.objects.filter(occupancy_title=key).update(occupancy_title=label)


def backward(apps, schema_editor):
    InspectionData = apps.get_model("jobs", "InspectionData")
    by_key = _presets(apps)
    for key, label in by_key.items():
        if key and key != label:
            InspectionData.objects.filter(occupancy_title=label).update(occupancy_title=key)


class Migration(migrations.Migration):
    dependencies = [
        ("jobs", "0031_move_valuation_fields"),
        ("presets", "0018_mortgage_type"),
    ]

    operations = [migrations.RunPython(forward, backward)]
