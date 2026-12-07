"""View as a test account: one login to try every role.

Someone with the Tester role picks a test account (an admin ticks "Test
account" on made-up users such as Test Valuer or Test Inspector). From then
on every request runs as that account, until they go back to their own.
Only test accounts can be chosen, so nobody can act or sign as a real person.

The choice lives in the tester's own session. Each request checks it again:
if the tester loses the role, or the account stops being a test account or
is deactivated, they are back to themselves at once. Starting and stopping
are audit-logged against the tester.
"""

from rest_framework import serializers
from rest_framework.authentication import SessionAuthentication
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.models import AuditLog

from .models import Role, User

SESSION_KEY = "view_as_user_id"


def can_view_as(user) -> bool:
    return bool(user and user.is_authenticated and user.is_active and Role.TESTER in (user.roles or []))


def test_accounts():
    return User.objects.filter(is_test_account=True, is_active=True).order_by("first_name", "last_name", "email")


def real_user(request):
    """Who is actually signed in, whether or not they are viewing as someone."""
    django_request = getattr(request, "_request", request)
    return getattr(django_request, "real_user", None) or django_request.user


class ViewAsMiddleware:
    """After sign-in (and Cloudflare's check, which must see the real person):
    swaps request.user for the chosen test account and keeps the tester as
    request.real_user."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        session = getattr(request, "session", None)
        target_id = session.get(SESSION_KEY) if session is not None else None
        if target_id is not None:
            me = request.user
            target = test_accounts().filter(pk=target_id).exclude(pk=getattr(me, "pk", None)).first()
            if can_view_as(me) and target is not None:
                request.real_user = me
                request.user = target
            else:
                session.pop(SESSION_KEY, None)
        return self.get_response(request)


class IsTester(BasePermission):
    def has_permission(self, request, view):
        return can_view_as(real_user(request))


class ViewAsView(APIView):
    """GET: the test accounts to choose from and who is chosen.
    POST {"user_id": n | null}: view as that account, or go back to yourself."""

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated, IsTester]

    def get(self, request):
        current = request.session.get(SESSION_KEY)
        return Response({
            "current": current,
            "accounts": [{"id": u.pk, "name": str(u), "roles": list(u.roles or [])} for u in test_accounts()],
        })

    def post(self, request):
        me = real_user(request)
        raw = request.data.get("user_id") if isinstance(request.data, dict) else None
        before = request.session.get(SESSION_KEY)
        if raw is None:
            request.session.pop(SESSION_KEY, None)
            target = None
        else:
            try:
                target = test_accounts().exclude(pk=me.pk).get(pk=int(raw))
            except (TypeError, ValueError, User.DoesNotExist):
                raise serializers.ValidationError({"user_id": "Choose one of the test accounts."}) from None
            request.session[SESSION_KEY] = target.pk
        if before != (target.pk if target else None):
            AuditLog.objects.create(
                model_name="User", object_id=str(me.pk), field_name="view_as",
                old_value=str(before) if before else None, new_value=str(target.pk) if target else None,
                changed_by=me,
            )
        return Response({"current": target.pk if target else None})
