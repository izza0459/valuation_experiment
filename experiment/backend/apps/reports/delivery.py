"""Sending an issued report to the bank from the app (Review & Send tab).

A request is recorded as queued, then `send_delivery` emails the issued PDF
(SMTP, configured through the EMAIL_* settings) and fills in `sent_at`, or
`error` if it fails.
"""

from __future__ import annotations

import logging

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.files.storage import default_storage
from django.core.mail import EmailMessage
from django.core.validators import validate_email
from django.utils import timezone

from apps.accounts.permissions import is_platform_admin
from apps.jobs.tabs import TabError

from .emails import draft
from .generate import stored_pdf_key
from .models import ReportDelivery

logger = logging.getLogger(__name__)


class DeliveryError(TabError):
    status = 400
    code = "validation"


class DeliveryNotAllowed(TabError):
    status = 403
    code = "forbidden"


def may_send(user, job) -> bool:
    """The admin who took the instruction sends the report; platform admins
    can too while the team is small."""
    return bool(user and (user.pk == job.admin_user_id or is_platform_admin(user)))


def bank_contacts(job) -> list[dict]:
    """The bank master's contacts that have an email address."""
    return [
        {"name": (c.get("name") or "").strip(), "email": c["email"].strip()}
        for c in ((job.bank.contacts if job.bank_id else None) or [])
        if isinstance(c, dict) and (c.get("email") or "").strip()
    ]


MAX_CC = 10


def clean_cc(cc, email) -> list[str]:
    """The copied addresses: stripped, blanks and repeats (and the main address)
    dropped, at most MAX_CC, each a valid email."""
    if cc in (None, ""):
        return []
    if not isinstance(cc, list) or not all(isinstance(c, str) for c in cc):
        raise DeliveryError("Some values are invalid.", errors={"cc": "Send a list of email addresses."})
    seen, cleaned = {email.lower()}, []
    for address in (c.strip() for c in cc):
        if address and address.lower() not in seen:
            seen.add(address.lower())
            cleaned.append(address)
    if len(cleaned) > MAX_CC:
        raise DeliveryError("Some values are invalid.", errors={"cc": f"Copy at most {MAX_CC} addresses."})
    bad = []
    for address in cleaned:
        try:
            validate_email(address)
        except ValidationError:
            bad.append(address)
    if bad:
        raise DeliveryError("Some values are invalid.",
                            errors={"cc": f"Not a valid email address: {', '.join(bad)}"})
    return cleaned


def request_delivery(job, user, email, name="", message="", subject=None, body=None, cc=None) -> ReportDelivery:
    if not may_send(user, job):
        raise DeliveryNotAllowed("Only the admin who created this job can send the report.")
    version = job.report_versions.filter(issued_at__isnull=False).order_by("-issued_at").first()
    if not job.is_locked or version is None:
        raise DeliveryError("The report can be sent once it has been issued.")

    email = (email or "").strip() if isinstance(email, str) else ""
    try:
        validate_email(email)
    except ValidationError as exc:
        raise DeliveryError("Some values are invalid.", errors={"email": "Enter a valid email address."}) from exc
    cc = clean_cc(cc, email)

    name = (name or "").strip() if isinstance(name, str) else ""
    if not name:
        name = next((c["name"] for c in bank_contacts(job) if c["email"].lower() == email.lower()), "")
    # The bank's email template, unless the sender edited the text.
    drafted = draft(job, name, user)
    subject = subject.strip() if isinstance(subject, str) and subject.strip() else drafted["subject"]
    body = body if isinstance(body, str) and body.strip() else drafted["body"]
    return ReportDelivery.objects.create(
        job=job,
        report_version=version,
        recipient_name=name[:255],
        recipient_email=email,
        cc=cc,
        message=message.strip() if isinstance(message, str) else "",
        subject=subject[:255],
        body=body,
        requested_by=user,
    )


def describe_delivery(delivery: ReportDelivery) -> dict:
    v = delivery.report_version
    return {
        "id": delivery.id,
        "recipient_name": delivery.recipient_name,
        "recipient_email": delivery.recipient_email,
        "cc": delivery.cc or [],
        "attachment_name": f"{delivery.job.file_stem}.pdf",
        "report_version": {"id": v.id, "job_version": v.job_version, "issued_at": v.issued_at},
        "message": delivery.message,
        "subject": delivery.subject,
        "status": delivery.status,
        "status_label": delivery.get_status_display(),
        "requested_by": str(delivery.requested_by) if delivery.requested_by else "",
        "requested_at": delivery.requested_at,
        "sent_at": delivery.sent_at,
        "error": delivery.error,
    }


def send_delivery(delivery_id: int) -> ReportDelivery:
    """Emails the delivery's report PDF and records the outcome on the log."""
    delivery = ReportDelivery.objects.select_related("job", "report_version", "requested_by").get(pk=delivery_id)
    if delivery.status == ReportDelivery.SENT:
        return delivery
    job, version = delivery.job, delivery.report_version
    ref = job.bayut_internal_reference_no
    if delivery.subject and delivery.body:
        subject, body = delivery.subject, delivery.body
    else:  # requested before email templates
        drafted = draft(job, delivery.recipient_name, delivery.requested_by)
        subject, body = drafted["subject"], drafted["body"]
    if delivery.message:
        body = f"{delivery.message}\n\n{body}"
    to, cc = [delivery.recipient_email], delivery.cc or None
    # Demo / staging: the report goes to our own inbox, never to the bank or the copied.
    if settings.REPORT_EMAIL_REDIRECT_TO:
        to = list(settings.REPORT_EMAIL_REDIRECT_TO)
        copied = f" and copy {', '.join(cc)}" if cc else ""
        cc = None
        subject = f"[DEMO for {delivery.recipient_email}] {subject}"
        body = f"[Demo: in production this would go to {delivery.recipient_email}{copied}.]\n\n{body}"
    try:
        email = EmailMessage(
            subject=subject,
            body=body,
            to=to,
            cc=cc,
            bcc=settings.REPORT_EMAIL_BCC,
            reply_to=[delivery.requested_by.email] if delivery.requested_by and delivery.requested_by.email else None,
        )
        # Rebuilt from the issued snapshot if the stored file was lost.
        with default_storage.open(stored_pdf_key(version)) as pdf:
            email.attach(f"{job.file_stem}.pdf", pdf.read(), "application/pdf")
        email.send(fail_silently=False)
    except Exception as exc:
        logger.exception("Sending report %s to %s failed", ref, delivery.recipient_email)
        delivery.status, delivery.error = ReportDelivery.FAILED, str(exc)[:1000]
        delivery.save(update_fields=["status", "error"])
        return delivery
    delivery.status, delivery.error, delivery.sent_at = ReportDelivery.SENT, "", timezone.now()
    delivery.save(update_fields=["status", "error", "sent_at"])
    return delivery
