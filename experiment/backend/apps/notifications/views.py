from django.db.models import Q
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Notification

LIMIT = 100


def _row(n: Notification) -> dict:
    job = n.job
    return {
        "id": n.id,
        "kind": n.kind,
        "needs_action": n.kind in Notification.ACTION_KINDS,
        "actor": str(n.actor) if n.actor else None,
        "comments": n.comments,
        "extra": n.extra,
        "job": {"id": job.id, "reference": job.bayut_internal_reference_no, "property": str(job.property)},
        "created_at": n.created_at,
        "read": n.read_at is not None,
    }


class NotificationListView(APIView):
    """The signed-in user's notifications, newest first.

    ?show=unread|action, ?kind=<kind>, ?q=<text> narrow the list. `unread`
    and `unread_by_kind` always describe the whole inbox, for the badge and
    the filter counts."""

    def get(self, request):
        mine = Notification.objects.filter(recipient=request.user)
        unread = mine.filter(read_at__isnull=True)
        rows = mine.select_related("job", "job__property", "actor")
        show = request.query_params.get("show")
        if show == "unread":
            rows = rows.filter(read_at__isnull=True)
        elif show == "action":
            rows = rows.filter(kind__in=Notification.ACTION_KINDS)
        if kind := request.query_params.get("kind"):
            rows = rows.filter(kind=kind)
        if q := request.query_params.get("q", "").strip():
            rows = rows.filter(
                Q(job__bayut_internal_reference_no__icontains=q) | Q(job__bank_reference_no__icontains=q)
                | Q(job__property__building_name__icontains=q) | Q(job__property__unit_number__icontains=q)
                | Q(job__property__community_name__icontains=q) | Q(comments__icontains=q)
                | Q(actor__first_name__icontains=q) | Q(actor__last_name__icontains=q)
            )
        by_kind = {k: 0 for k, _ in Notification.KIND_CHOICES}
        for kind in unread.values_list("kind", flat=True):
            by_kind[kind] += 1
        return Response({
            "results": [_row(n) for n in rows[:LIMIT]],
            "unread": sum(by_kind.values()),
            "unread_by_kind": by_kind,
            "action_unread": sum(by_kind[k] for k in Notification.ACTION_KINDS),
        })


class NotificationReadView(APIView):
    """Marks notifications read: {"ids": [...]} or {"all": true}. Also
    {"job": id} for everything about one lead, used when it is opened."""

    def post(self, request):
        rows = Notification.objects.filter(recipient=request.user, read_at__isnull=True)
        data = request.data or {}
        if data.get("all"):
            pass
        elif data.get("job"):
            rows = rows.filter(job_id=data["job"])
        else:
            rows = rows.filter(pk__in=[i for i in data.get("ids", []) if str(i).isdigit()])
        done = rows.update(read_at=timezone.now())
        return Response({"marked": done})
