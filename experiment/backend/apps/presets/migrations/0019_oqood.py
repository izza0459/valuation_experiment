from django.db import migrations
from django.db.models import Max


def apply(apps, schema_editor):
    """Oqood: a title document type that was in neither preset list. Only its
    own rows are touched; the rest may have been edited in Admin."""
    PresetOption = apps.get_model("presets", "PresetOption")
    for key in ("title_doc_type", "document_type"):
        top = PresetOption.objects.filter(field_key=key).aggregate(m=Max("order"))["m"]
        row, _ = PresetOption.objects.get_or_create(
            field_key=key, value="oqood",
            defaults={"label": "Oqood", "order": (-1 if top is None else top) + 1, "active": True},
        )
        if not row.active:
            row.active = True
            row.save(update_fields=["active"])


class Migration(migrations.Migration):

    dependencies = [
        ("presets", "0018_mortgage_type"),
    ]

    operations = [migrations.RunPython(apply, migrations.RunPython.noop)]
