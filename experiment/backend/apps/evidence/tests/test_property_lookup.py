"""The "Fetch data" lookup (apps.evidence.lookup). Fake providers live here only."""
from datetime import UTC, datetime

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import Role, User
from apps.evidence import lookup

pytestmark = pytest.mark.django_db

URL = "/api/property-lookup/"
NOW = datetime(2026, 1, 1, tzinfo=UTC)


def make_fake(source, fields, ref="ref-1", seen=None):
    class Fake:
        def lookup(self, query):
            if seen is not None:
                seen.append(query)
            return lookup.LookupHit(source, ref, NOW, fields)

    Fake.source = source
    return Fake


class Failing:
    source = "property_monitor"

    def lookup(self, query):
        raise RuntimeError("down")


@pytest.fixture
def client():
    c = APIClient()
    c.force_authenticate(User.objects.create(username="ops", email="ops@example.com", roles=[Role.OPS]))
    return c


def register(monkeypatch, settings, **providers):
    for name, cls in providers.items():
        monkeypatch.setitem(lookup.REGISTRY, name, cls)
    settings.PROPERTY_LOOKUP_PROVIDERS = list(providers)


def test_not_available_by_default(client):
    res = client.get(URL).json()
    assert res["available"] is False and res["message"] == lookup.NOT_CONNECTED
    res = client.post(URL, {"title_deed_no": "X1"}, format="json")
    assert res.status_code == 200
    assert res.json()["connected"] is False and res.json()["message"] == lookup.NOT_CONNECTED
    assert res.json()["fields"] == []


def test_a_configured_name_without_a_client_is_not_available(client, settings):
    settings.PROPERTY_LOOKUP_PROVIDERS = ["property_monitor", "bayut"]
    assert client.get(URL).json()["available"] is False


def test_a_registered_provider_is_asked_and_its_fields_carry_the_source(client, monkeypatch, settings):
    seen = []
    pm = make_fake("property_monitor", {"building_name": "B"}, "pm-7", seen)
    register(monkeypatch, settings, property_monitor=pm)
    assert client.get(URL).json()["available"] is True
    body = client.post(URL, {"title_deed_no": "X1", "doc_type": "title_deed"}, format="json").json()
    assert body["connected"] is True and body["matched"] is True
    assert seen[0].title_deed_no == "X1"
    f = body["fields"][0]
    assert (f["key"], f["value"], f["source"], f["source_ref"]) == ("building_name", "B", "property_monitor", "pm-7")


def test_the_first_source_wins_and_the_second_fills_gaps(client, monkeypatch, settings):
    register(monkeypatch, settings,
             property_monitor=make_fake("property_monitor", {"bua_sqm": "50"}),
             bayut=make_fake("bayut", {"bua_sqm": "60", "no_of_bedrooms": "2"}, "b-1"))
    fields = {f["key"]: f for f in client.post(URL, {"title_deed_no": "X1"}, format="json").json()["fields"]}
    assert (fields["bua_sqm"]["value"], fields["bua_sqm"]["source"]) == ("50", "property_monitor")
    assert (fields["no_of_bedrooms"]["value"], fields["no_of_bedrooms"]["source"]) == ("2", "bayut")


def test_fields_outside_the_whitelist_are_dropped(client, monkeypatch, settings):
    register(monkeypatch, settings,
             property_monitor=make_fake("property_monitor", {"market_value": "1", "developer": "D"}))
    keys = [f["key"] for f in client.post(URL, {"title_deed_no": "X1"}, format="json").json()["fields"]]
    assert keys == ["developer"]


def test_a_failing_provider_is_skipped(client, monkeypatch, settings):
    register(monkeypatch, settings, property_monitor=Failing, bayut=make_fake("bayut", {"developer": "D"}))
    body = client.post(URL, {"title_deed_no": "X1"}, format="json").json()
    assert [f["source"] for f in body["fields"]] == ["bayut"]


def test_not_enough_details_is_400(client):
    for data in ({}, {"unit_number": "1", "building_name": "B"}, {"title_doc_property_no": "1"}):
        res = client.post(URL, data, format="json")
        assert res.status_code == 400 and res.json()["detail"] == lookup.NOT_ENOUGH


def test_only_people_who_create_jobs_may_use_it():
    inactive = User.objects.create(username="gone", email="g@example.com", is_active=False)
    c = APIClient()
    c.force_authenticate(inactive)
    assert c.get(URL).status_code == 403
    assert APIClient().get(URL).status_code in (401, 403)
