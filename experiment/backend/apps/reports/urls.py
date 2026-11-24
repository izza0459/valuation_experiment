from django.urls import path

from .views import (
    CommentaryFillView,
    EmailDraftView,
    ReportDeliveryView,
    ReportPdfView,
    ReportPreviewView,
    ReportVersionsView,
)

urlpatterns = [
    path("jobs/<int:pk>/commentary/fill/", CommentaryFillView.as_view(), name="commentary-fill"),
    path("jobs/<int:pk>/report/preview/", ReportPreviewView.as_view(), name="report-preview"),
    path("jobs/<int:pk>/report/", ReportVersionsView.as_view(), name="report-versions"),
    path("jobs/<int:pk>/report/<int:version_id>/pdf/", ReportPdfView.as_view(), name="report-pdf"),
    path("jobs/<int:pk>/report/send/", ReportDeliveryView.as_view(), name="report-send"),
    path("jobs/<int:pk>/report/send/draft/", EmailDraftView.as_view(), name="report-send-draft"),
]
