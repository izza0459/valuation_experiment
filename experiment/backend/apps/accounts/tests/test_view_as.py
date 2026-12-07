"""View as a test account: testers try every role from one login, only
test accounts can be chosen, and it is checked on every request."""
import pytest
from rest_framework.test import APIClient

from apps.accounts.models import Role, User
from apps.audit.models import AuditLog

pytestmark = pytest.mark.django_db


def person(name, roles=(), test=False, **extra):
    return User.objects.create(username=name, email=f"{name}@example.com", first_name=name.title(),
                               roles=list(roles), is_test_account=test, **extra)


@pytest.fixture
def tester():
    return person("izza", [Role.ADMIN, Role.TESTER])


@pytest.fixture
def test_valuer():
    return person("tval", [Role.VALUER], test=True)


def signed_in(user):
    client = APIClient()
    client.force_login(user)
    return client


def me(client):
    return client.get("/api/auth/me/").json()


def test_tester_views_as_a_test_account_and_back(tester, test_valuer):
    client = signed_in(tester)
    body = client.get("/api/auth/view-as/").json()
    assert [a["id"] for a in body["accounts"]] == [test_valuer.pk] and body["current"] is None
    assert me(client)["can_view_as"] is True

    assert client.post("/api/auth/view-as/", {"user_id": test_valuer.pk}, format="json").status_code == 200
    now = me(client)
    assert now["user"]["id"] == test_valuer.pk and now["user"]["roles"] == [Role.VALUER]
    assert now["real_user"]["id"] == tester.pk and now["can_view_as"] is True
    # Admin-only pages follow the test account's roles.
    assert client.get("/api/admin/users/").status_code == 403

    client.post("/api/auth/view-as/", {"user_id": None}, format="json")
    back = me(client)
    assert back["user"]["id"] == tester.pk and "real_user" not in back
    logs = AuditLog.objects.filter(field_name="view_as", changed_by=tester).order_by("id")
    picked = str(test_valuer.pk)
    assert [(log.old_value, log.new_value) for log in logs] == [(None, picked), (picked, None)]


def test_only_test_accounts_can_be_chosen(tester):
    real = person("dan", [Role.VALUER])
    client = signed_in(tester)
    assert client.post("/api/auth/view-as/", {"user_id": real.pk}, format="json").status_code == 400
    assert client.post("/api/auth/view-as/", {"user_id": "x"}, format="json").status_code == 400
    assert me(client)["user"]["id"] == tester.pk


def test_without_the_tester_role_there_is_no_switch(test_valuer):
    admin = person("boss", [Role.ADMIN], is_staff=True)
    client = signed_in(admin)
    assert client.post("/api/auth/view-as/", {"user_id": test_valuer.pk}, format="json").status_code == 403
    assert "can_view_as" not in me(client)


def test_checked_again_on_every_request(tester, test_valuer):
    client = signed_in(tester)
    client.post("/api/auth/view-as/", {"user_id": test_valuer.pk}, format="json")
    User.objects.filter(pk=test_valuer.pk).update(is_test_account=False)
    assert me(client)["user"]["id"] == tester.pk
    User.objects.filter(pk=test_valuer.pk).update(is_test_account=True)
    client.post("/api/auth/view-as/", {"user_id": test_valuer.pk}, format="json")
    User.objects.filter(pk=tester.pk).update(roles=[Role.ADMIN])
    assert me(client)["user"]["id"] == tester.pk


def test_admin_adds_a_test_account_without_an_email(tester):
    client = signed_in(tester)
    res = client.post("/api/admin/users/", {"first_name": "Test", "last_name": "Inspector", "email": "",
                                             "roles": [Role.INSPECTOR], "is_test_account": True}, format="json")
    assert res.status_code == 201, res.json()
    assert res.json()["email"] == "test-test-inspector@test.invalid"
    again = client.post("/api/admin/users/", {"first_name": "Test", "last_name": "Inspector",
                                               "is_test_account": True}, format="json")
    assert again.json()["email"] == "test-test-inspector-2@test.invalid"
    # A real person still needs an email.
    assert client.post("/api/admin/users/", {"first_name": "Real", "email": ""}, format="json").status_code == 400
