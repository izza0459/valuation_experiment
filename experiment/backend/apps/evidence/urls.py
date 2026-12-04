from django.urls import path

from .views import (
    AvmView,
    DldDataView,
    EvidenceItemView,
    EvidenceListView,
    JobDldView,
    ParseListingView,
    PropertyLookupView,
)

urlpatterns = [
    path("jobs/<int:pk>/evidence/", EvidenceListView.as_view(), name="evidence-list"),
    path("jobs/<int:pk>/evidence/<int:link_id>/", EvidenceItemView.as_view(), name="evidence-item"),
    path("jobs/<int:pk>/avm/", AvmView.as_view(), name="avm"),
    path("jobs/<int:pk>/evidence/dld/", JobDldView.as_view(), name="evidence-dld"),
    path("jobs/<int:pk>/evidence/parse/", ParseListingView.as_view(), name="evidence-parse"),
    path("property-lookup/", PropertyLookupView.as_view(), name="property-lookup"),
    path("evidence/dld/", DldDataView.as_view(), name="dld-data"),
]
