"""The field config drives both the UI and (eventually) validation, so
its conditional rules must not depend on text an admin can edit."""
import pytest

from apps.jobs.constants import PLOT_BEARING_CATEGORIES
from apps.jobs.field_config import TABS, get_tab, serialize_config
from apps.presets.models import PresetOption

pytestmark = pytest.mark.django_db


def all_fields():
    for tab in TABS:
        for field in tab["fields"]:
            yield tab["key"], field


def find_field(tab_key, field_key):
    return next(f for f in get_tab(tab_key)["fields"] if f["key"] == field_key)


MOVED = [
    "interest_valued", "lease_expiry", "acquisition_method", "market_commentary", "ground_elevation",
    "bua_sqm", "bua_sqft", "bua_source", "plot_area_sqm", "plot_area_sqft", "plot_area_source",
    "disclosure", "capacity_of_valuer", "departures",
]


class TestStructure:
    def test_tabs_match_the_spec(self):
        assert [tab["key"] for tab in serialize_config()] == [
            "instructions", "address", "scheduling", "checklist", "summary", "inspection", "photos",
            "location", "valuation", "documents", "evidence", "review",
        ]
        assert [tab["order"] for tab in TABS] == sorted(tab["order"] for tab in TABS)

    def test_the_preliminary_check_fields_sit_at_the_top_of_valuation(self):
        keys = [f["key"] for f in get_tab("valuation")["fields"]]
        assert keys[:len(MOVED) + 1] == [*MOVED, "valuation_date"]
        assert not set(MOVED) & {f["key"] for f in get_tab("summary")["fields"]}

    def test_lease_expiry_follows_interest_valued_on_the_valuation_tab(self):
        assert find_field("valuation", "lease_expiry")["visible_if"] == {
            "field": "valuation.interest_valued", "op": "eq", "value": "international_long_leasehold"}

    def test_every_tab_belongs_to_a_stage(self):
        from apps.jobs.field_config import STAGES

        stages = {s["key"] for s in STAGES}
        assert all(tab["stage"] in stages for tab in TABS)

    def test_a_stages_tabs_sit_together(self):
        """The workspace groups the tab bar by stage."""
        seen = []
        for tab in TABS:
            if not seen or seen[-1] != tab["stage"]:
                assert tab["stage"] not in seen, f"{tab['key']} splits the {tab['stage']} stage"
                seen.append(tab["stage"])

    def test_every_field_key_is_unique_within_its_tab(self):
        for tab in TABS:
            keys = [f["key"] for f in tab["fields"]]
            assert len(keys) == len(set(keys)), f"duplicate keys in {tab['key']}"


class TestConditionalRules:
    @pytest.mark.parametrize("tab_key,field_key", [
        ("checklist", "land_rate_applied"), ("instructions", "contact_for_access"),
        ("instructions", "report_template"), ("summary", "type_of_property"),
        ("inspection", "service_charge"), ("location", "coastline_distance_km"),
        ("location", "property_age_band"), ("valuation", "forced_sale_value"),
        ("valuation", "as_is_value"), ("valuation", "market_rent_low"),
    ])
    def test_fields_outside_the_sheet_and_report_are_hidden(self, tab_key, field_key):
        """Only what the field dictionary or the report template uses is on
        the form (the columns stay, so existing data is kept)."""
        assert field_key not in [f["key"] for f in get_tab(tab_key)["fields"]]

    def test_tenant_name_and_expiry_are_not_asked_for(self):
        keys = {f["key"] for f in get_tab("inspection")["fields"]}
        assert not keys & {"tenant_name", "tenancy_expiry"}

    @pytest.mark.parametrize(
        "tab_key,field_key",
        [
            ("checklist", "satellite_measurement"),
            ("valuation", "plot_area_sqm"),
            ("inspection", "accommodation_by_storey"),
            ("inspection", "rear_views"),
            # Regression: these two were left always-visible, so an apartment
            # showed a plot-area source and a calculated plot sqft.
            ("valuation", "plot_area_sqft"),
            ("valuation", "plot_area_source"),
            ("valuation", "reinstatement_value"),
        ],
    )
    def test_plot_rules_share_one_constant(self, tab_key, field_key):
        rule = find_field(tab_key, field_key)["visible_if"]
        assert rule["value"] == list(PLOT_BEARING_CATEGORIES)

    @pytest.mark.parametrize("category", ["villa", "custom_villa", "townhouse", "duplex", "apartment"])
    def test_storeys_follow_the_four_plot_bearing_categories(self, category):
        from apps.jobs.tabs import is_field_visible
        context = {"summary": {"property_category": category}}
        plot_bearing = category != "apartment"
        for key in ("accommodation_by_storey", "floors_above_ground", "has_basement"):
            assert is_field_visible(find_field("inspection", key), context) is plot_bearing, key
        assert is_field_visible(find_field("inspection", "accommodation_details"), context) is not plot_bearing

    def test_mortgage_type_follows_the_bank_reference_for_mortgage_work(self):
        keys = [f["key"] for f in get_tab("instructions")["fields"]]
        assert keys[keys.index("bank_reference_no") + 1] == "mortgage_type"
        field = find_field("instructions", "mortgage_type")
        assert field["visible_if"] == {"field": "instructions.purpose", "op": "eq", "value": "mortgage_security"}
        assert field["report"] == "optional"
        assert field["options_key"] == "mortgage_type"

    def test_every_rule_uses_a_supported_operator(self):
        for _, field in all_fields():
            rule = field["visible_if"]
            if rule:
                assert rule["op"] in {"eq", "in", "not_in", "is_true"}, field["key"]


class TestPresetValues:
    def test_value_is_derived_from_the_label(self):
        option = PresetOption.objects.create(field_key="property_category", label="Town House")
        assert option.value == "town_house"

    def test_renaming_a_label_keeps_the_stable_value(self):
        """The whole point: visibility rules reference `value`, so an
        admin editing the display text must not break them."""
        PresetOption.objects.filter(field_key="property_category").delete()  # seeded by migration
        option = PresetOption.objects.create(field_key="property_category", label="Villa")
        assert option.value == "villa"

        option.label = "Villa (detached)"
        option.save()
        option.refresh_from_db()

        assert option.value == "villa"
        assert option.value in PLOT_BEARING_CATEGORIES

    def test_explicit_value_is_respected(self):
        PresetOption.objects.filter(field_key="property_category").delete()  # seeded by migration
        option = PresetOption.objects.create(
            field_key="property_category", value="townhouse", label="Townhouse / Terraced"
        )
        assert option.value == "townhouse"


class TestGroupsAndAvmFields:
    def test_every_field_has_a_group_key_and_every_tab_a_groups_list(self):
        for tab in TABS:
            assert isinstance(tab["groups"], list)
            keys = {g["key"] for g in tab["groups"]}
            for field in tab["fields"]:
                assert "group" in field
                if field["group"]:
                    assert field["group"] in keys, (tab["key"], field["key"])

    def test_registered_valuer_is_on_instructions_in_the_signing_valuer_group(self):
        assert find_field("instructions", "registered_valuer")["group"] == "responsibility"
        assert "registered_valuer" not in [f["key"] for f in get_tab("address")["fields"]]
        assert get_tab("instructions")["fields"][-1]["key"] == "registered_valuer"
        assert len(get_tab("instructions")["groups"]) == 5 and len(get_tab("address")["groups"]) == 3

    def test_the_deviation_reason_is_internal(self):
        from apps.jobs.field_config import REPORT_OPTIONAL

        field = find_field("valuation", "avm_deviation_reason")
        assert field["report"] == "internal" and field["report_optional"] is False
        assert field["visible_if"] == {"field": "avm.over_threshold", "op": "is_true"}
        assert "avm_deviation_reason" not in REPORT_OPTIONAL.get("valuation", [])

    def test_storage_resolves(self):
        from apps.jobs.tabs import resolve_storage

        for tab, key in (("valuation", "avm_deviation_reason"), ("scheduling", "call_back_at"),
                         ("instructions", "registered_valuer")):
            assert resolve_storage(tab, key) is not None
