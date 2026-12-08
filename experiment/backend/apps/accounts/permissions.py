"""Role-based access control (CLAUDE.md §3 roles, §7 "RBAC").

Job access is driven by the role FKs on the Job itself rather than by
global groups: one person commonly holds several roles on one job, and
different people hold them on the next.
"""

from rest_framework import permissions

from .models import Role

# Which Job field corresponds to which role (CLAUDE.md §3).
JOB_ROLE_FIELDS = {
    Role.ADMIN: "admin_user",
    Role.INSPECTOR: "inspected_by",
    Role.VALUER: "valuer",
    Role.PEER_REVIEWER: "peer_reviewer",
    Role.COUNTER_SIGNATORY: "counter_signatory",
}


def is_platform_admin(user) -> bool:
    """Platform admins (and Django staff) see everything — the valuation
    team is small and admins create and issue the work."""
    if not user or not user.is_authenticated:
        return False
    return user.is_staff or user.is_superuser or Role.ADMIN in (user.roles or [])


def has_global_role(user, role) -> bool:
    return bool(user and user.is_authenticated and role in (user.roles or []))


def may_review_own_work(user) -> bool:
    """Holds the Peer reviewer override: may be the peer reviewer on a job
    where they are also the valuer or signing valuer."""
    return has_global_role(user, Role.PEER_REVIEW_OVERRIDE) if user else False


def can_create_jobs(user) -> bool:
    """Taking an instruction in: anyone signed in. What they may do with the
    job afterwards still follows their roles (ops: Setup only; a valuer who
    takes it in becomes its valuer and carries on)."""
    return bool(user and user.is_authenticated and user.is_active)


# These open every lead but act only on the leads they are assigned to.
SEE_ALL_ROLES = (Role.VALUER, Role.OPS, Role.PEER_REVIEWER, Role.INSPECTOR)


def sees_all_jobs(user) -> bool:
    """Platform admins, valuers, ops, peer reviewers and inspectors see every job; doing
    anything on one still needs a role on it (roles_on_job)."""
    return is_platform_admin(user) or any(has_global_role(user, role) for role in SEE_ALL_ROLES)


def can_see_dashboard(user) -> bool:
    """Admins, and managers for their team. Everyone else works from Jobs."""
    if not user or not user.is_authenticated:
        return False
    return is_platform_admin(user) or user.direct_reports.filter(is_active=True).exists()


def roles_on_job(user, job) -> set[str]:
    """Every role this user holds on this job, which may be several."""
    if not user or not user.is_authenticated:
        return set()
    held = {
        role
        for role, field in JOB_ROLE_FIELDS.items()
        if getattr(job, f"{field}_id", None) == user.id
    }
    # The signing valuer isn't a separate role, but it must grant access.
    if getattr(job, "registered_valuer_id", None) == user.id:
        held.add(Role.VALUER)
    # Ops look after Setup on the leads they hold (the lead's Ops/admin).
    if Role.OPS in (user.roles or []) and getattr(job, "admin_user_id", None) == user.id:
        held.add(Role.OPS)
    return held


def can_access_job(user, job) -> bool:
    return sees_all_jobs(user) or bool(roles_on_job(user, job))


def visible_jobs(queryset, user):
    """Scopes a Job queryset to what `user` is entitled to see."""
    from django.db.models import Q

    if sees_all_jobs(user):
        return queryset
    if not user or not user.is_authenticated:
        return queryset.none()

    condition = Q(registered_valuer=user)
    for field in JOB_ROLE_FIELDS.values():
        condition |= Q(**{field: user})
    return queryset.filter(condition).distinct()


def team_condition(user_ids):
    """Jobs where anyone in `user_ids` holds a role (a manager's team view)."""
    from django.db.models import Q

    condition = Q(registered_valuer_id__in=user_ids)
    for field in JOB_ROLE_FIELDS.values():
        condition |= Q(**{f"{field}_id__in": user_ids})
    return condition


def dashboard_jobs(queryset, user, person=None):
    """The jobs a dashboard covers: an admin sees everything; a manager their
    own and their team's (everyone below them); anyone else their own.
    `person` narrows it to one person the viewer may see."""
    if not user or not user.is_authenticated:
        return queryset.none()
    allowed = None if is_platform_admin(user) else user.team_ids()
    if person is not None:
        if allowed is not None and person not in allowed:
            return queryset.none()
        return queryset.filter(team_condition({person})).distinct()
    if allowed is None:
        return queryset
    return queryset.filter(team_condition(allowed)).distinct()


class IsPlatformAdmin(permissions.BasePermission):
    """Admin-only endpoints: creating instructions and managing users, banks
    and presets."""

    message = "Only an admin can do this."

    def has_permission(self, request, view):
        return is_platform_admin(request.user)


class CanCreateJobs(permissions.BasePermission):
    message = "Sign in to add an instruction."

    def has_permission(self, request, view):
        return can_create_jobs(request.user)


class IsJobParticipantOrAdmin(permissions.BasePermission):
    """Object-level guard for Job (and job-owned) endpoints: reading needs
    access to the job; changing anything needs a role on it (or admin).
    A view that decides who may act itself sets `checks_own_actors = True`."""

    message = "You do not hold a role on this job."

    def has_object_permission(self, request, view, obj):
        job = obj if hasattr(obj, "status") else getattr(obj, "job", None)
        if job is None:
            return False
        if request.method in permissions.SAFE_METHODS or getattr(view, "checks_own_actors", False):
            return can_access_job(request.user, job)
        if is_platform_admin(request.user) or roles_on_job(request.user, job):
            return True
        self.message = "You can view this lead, but only the people assigned to it can work on it."
        return False
