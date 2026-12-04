"""
Config-driven field definitions for the job form (CLAUDE.md §4, §8).

This is the single source of truth for which fields exist, their type,
whether they're required, when they're visible, and where their dropdown
options come from (apps.presets.PresetOption.field_key). The frontend
fetches this (see apps.jobs.views.FieldConfigView) to render the form;
the backend uses the same structure to validate submitted tab data.
Options/value lists themselves are NOT hard-coded here — they live in
PresetOption, keyed by `options_key` below (CLAUDE.md: "all dropdown
option lists are admin-editable presets, not hard-coded").

visible_if is a small (field, op, value) rule evaluated against the rest
of the job's tab data — deliberately simple; extend if a real rule engine
is ever needed.
"""

from .constants import PARKING_PRESENT, PLOT_BEARING_CATEGORIES

FIELD_TYPES = {
    "text", "textarea", "number", "decimal", "boolean", "date", "datetime",
    "select", "multiselect", "user", "library", "names",
    # Rooms per storey of a villa (CRM feedback IN-05).
    "storeys",
}

# Purposes that name a free-text client organisation instead of a bank.
NON_BANK_PURPOSES = ["audit_purpose", "internal_purpose"]
MORTGAGE = {"field": "instructions.purpose", "op": "eq", "value": "mortgage_security"}
PLOT_BEARING = {"field": "summary.property_category", "op": "in", "value": list(PLOT_BEARING_CATEGORIES)}
NOT_PLOT_BEARING = {"field": "summary.property_category", "op": "not_in", "value": list(PLOT_BEARING_CATEGORIES)}


def field(key, label, type, *, required=False, default=None, options_key=None,
          visible_if=None, calculated=False, help_text="", free_text=False, dropdown=False,
          append=False, custom=False, group=""):
    assert type in FIELD_TYPES, f"unknown field type {type!r} for {key}"
    return {
        "key": key,
        "label": label,
        "type": type,
        "required": required,
        "default": default,
        "options_key": options_key,
        "visible_if": visible_if,
        "calculated": calculated,  # computed server-side; read-only in the UI
        "help_text": help_text,
        # The option's label is stored rather than a key (community, emirate).
        # With `dropdown` it must be one of the options; without, the options
        # are only suggestions and any text is accepted.
        "free_text": free_text,
        "dropdown": dropdown,
        # Library fields: picking an entry adds its text instead of replacing it.
        "append": append,
        # Multiselects: anything not in the list can be typed in and is
        # printed as typed (CRM feedback IN-04, VL-03).
        "custom": custom,
        # Fields are shown under a headed section per group (the tab's `groups`).
        "group": group,
    }


TABS = [
    # --- Setup (ops) -------------------------------------------------------------
    {
        "key": "instructions",
        "label": "Instructions",
        "stage": "setup",
        "order": 1,
        "groups": [
            {"key": "client", "label": "Client"},
            {"key": "references", "label": "References and dates"},
            {"key": "contact", "label": "Contact for access"},
            {"key": "conflict", "label": "Conflict of interest"},
            {"key": "responsibility", "label": "Signing valuer"},
        ],
        "fields": [
            field("purpose", "Purpose", "select", required=True, options_key="purpose",
                  default="mortgage_security", group="client"),
            field("bank", "Bank / Organisation", "select", required=True, options_key="bank",
                  visible_if=MORTGAGE, group="client"),
            field("bank_reference_no", "Bank Reference No.", "text", visible_if=MORTGAGE,
                  help_text="Filled in from the bank's code when the bank is picked; edit if needed.", group="client"),
            field("mortgage_type", "Mortgage Type", "select", options_key="mortgage_type", visible_if=MORTGAGE,
                  help_text="Whether the mortgage is for a new purchase or a refinance.", group="client"),
            field("client_name", "Organisation / Client name", "text", required=True,
                  visible_if={"field": "instructions.purpose", "op": "in", "value": NON_BANK_PURPOSES}, group="client"),
            field("billing_address", "Billing address", "textarea",
                  help_text="Auto-filled from the Bank master once the SLA is signed.", group="client"),
            field("bayut_internal_reference_no", "Bayut Internal Reference No.", "text", calculated=True,
                  group="references"),
            field("date_time_request_received", "Date/Time request received", "datetime", group="references"),
            field("date_of_instruction", "Date of Instruction", "date", required=True, group="references"),
            field("contact_name", "Contact name", "text", help_text="Who to call for access.", group="contact"),
            field("contact_role", "Contact is", "select", options_key="contact_role",
                  help_text="Whether the contact is the owner, the applicant or someone else.", group="contact"),
            field("contact_number", "Contact number", "text", group="contact"),
            # Conflict of interest (CRM feedback LG-01).
            field("coi_suggestion", "Conflict of interest (COI) suggestion", "text", calculated=True,
                  help_text="From instructions in the last 12 months for this property.", group="conflict"),
            field("coi_check", "Conflict of interest (COI) check", "select", required=True, options_key="coi_check",
                  help_text="Yes if any earlier instruction is a real conflict; Yes needs the client's written consent "
                            "uploaded before Setup can finish.", group="conflict"),
            field("coi_confirmed", "COI answered by", "text", calculated=True, group="conflict"),
            field("registered_valuer", "Registered Valuer", "user", required=True,
                  help_text="The signing valuer.", group="responsibility"),
        ],
    },
    {
        "key": "address",
        "label": "Property Address",
        "stage": "setup",
        "order": 2,
        "groups": [
            {"key": "location", "label": "Location"},
            {"key": "parties", "label": "Parties"},
            {"key": "title_document", "label": "Title document"},
        ],
        "fields": [
            field("unit_number", "Unit Number", "text", group="location"),
            field("building_name", "Building Name", "text",
                  help_text="Villa community name for villas.", group="location"),
            field("community_name", "Community Name", "select", options_key="community", free_text=True,
                  group="location"),
            field("latitude", "Latitude", "decimal", group="location"),
            field("longitude", "Longitude", "decimal", group="location"),
            field("applicant_name", "Applicant name(s)", "names", required=True, group="parties"),
            field("ownership_name", "Owner name(s)", "names", group="parties"),
            field("title_doc_type", "Title Document", "select", options_key="title_doc_type", group="title_document"),
            field("title_deed_no", "Title Deed No.", "text",
                  visible_if={"field": "address.title_doc_type", "op": "eq", "value": "title_deed"},
                  group="title_document"),
            field("oqood_no", "Oqood No.", "text",
                  visible_if={"field": "address.title_doc_type", "op": "eq", "value": "oqood"}, group="title_document"),
            field("title_doc_property_no", "Property No. as per document", "text", group="title_document"),
            field("title_doc_plot_no", "Plot No. as per document", "text", group="title_document"),
            field("title_doc_municipality_no", "Municipality No. as per document", "text", group="title_document"),
            field("title_doc_building_no", "Building No. as per document", "text", group="title_document"),
            field("title_doc_building_name", "Building Name as per document", "text",
                  help_text="Leave blank if it matches the Building Name above.", group="title_document"),
            field("title_doc_community_name", "Community Name as per document", "text",
                  help_text="Leave blank if it matches the Community Name above.", group="title_document"),
            field("title_doc_emirate", "Emirate", "select", options_key="emirate", default="Dubai",
                  free_text=True, dropdown=True, group="title_document"),
            field("address_as_per_document", "Address as per document", "textarea", calculated=True,
                  help_text="Printed as the property's address on the report.", group="title_document"),
        ],
    },
    # --- Scheduling (inspector): booking the inspection (CRM feedback SC-01..04) ---------
    {
        "key": "scheduling",
        "label": "Scheduling",
        "stage": "scheduling",
        "order": 2.5,
        "fields": [
            # Carried over from Setup, read-only.
            field("organisation_name", "Bank", "text", calculated=True),
            field("contact_name", "POC name", "text", calculated=True),
            field("contact_role_label", "POC is", "text", calculated=True, help_text="From Setup."),
            field("contact_number", "POC phone", "text", calculated=True),
            field("map_link", "Map link", "text", calculated=True,
                  help_text="From the coordinates on Property Address."),
            field("call_status", "Call status", "select", options_key="call_status"),
            field("call_remark", "Remark", "textarea",
                  visible_if={"field": "scheduling.call_status", "op": "in",
                              "value": ["answered_not_scheduled", "utc"]},
                  help_text="Why it isn't booked yet, or when to call back."),
            field("call_back_at", "Call back on", "datetime",
                  visible_if={"field": "scheduling.call_status", "op": "in",
                              "value": ["answered_not_scheduled", "utc"]},
                  help_text="Optional: when to try the contact again. Shown on the Dashboard when it falls due."),
            field("inspection_booked_at", "Inspection date and time", "datetime",
                  visible_if={"field": "scheduling.call_status", "op": "eq", "value": "answered_scheduled"},
                  help_text="Saving it moves the job to Inspection."),
        ],
    },
    # --- Inspection (valuer) --------------------------------------------------------
    {
        "key": "checklist",
        "label": "Check List",
        "stage": "inspection",
        "order": 3,
        "fields": [
            field("inspected_by", "Inspected By", "user", required=True),
            field("valuer", "Valuer", "user", required=True),
            field("peer_reviewer", "Peer Reviewer", "user"),
            field("dld_location_checked", "DLD Location checked", "boolean", default=False,
                  help_text="Checked on the Makani website / DDA."),
            field("makani_photo", "Makani Photo", "boolean", default=False),
            field("dewa_photo", "DEWA Photo", "boolean", default=False),
            field("newly_handed_over", "Newly Handed Over", "boolean", default=False),
            field("satellite_measurement", "Satellite Imagery", "boolean", visible_if=PLOT_BEARING,
                  help_text="Cross-check applicable to villas, townhouses, duplexes and custom villas only."),
        ],
    },
    {
        "key": "summary",
        "label": "Preliminary Check",
        "stage": "inspection",
        "order": 4,
        "fields": [
            field("makani_number", "Makani Number", "text"),
            field("dewa_number", "DEWA Number", "text"),
            field("information_provided", "Information Provided", "multiselect", options_key="information_provided"),
            field("property_floor_no", "Property Floor No.", "text"),
            field("floor_configuration", "Floor Configuration", "text", help_text="e.g. B+G+2P+10"),
            field("total_floors", "Total Floors", "number",
                  help_text="Floors in the building, ground floor included: 3 prints as G+2."),
            field("no_of_bedrooms", "No. of Bedrooms", "number"),
            field("property_category", "Property Category", "select", required=True, options_key="property_category"),
            field("property_sub_type", "Sub-type", "text", visible_if=PLOT_BEARING,
                  help_text='e.g. "Corner", "Single row".'),
            field("parking", "Parking", "select", options_key="parking"),
            field("no_of_parkings", "No. of Parkings", "number",
                  visible_if={"field": "summary.parking", "op": "in", "value": list(PARKING_PRESENT)}),
            field("has_assumptions", "Assumptions", "boolean", default=False,
                  help_text="The standard Assumptions paragraph always prints; Yes adds the ones that apply."),
            field("assumptions", "Assumptions adopted", "library", options_key="assumption",
                  visible_if={"field": "summary.has_assumptions", "op": "eq", "value": True},
                  help_text="Add as many library entries as apply, then edit the text."),
            field("has_special_assumptions", "Special Assumptions", "boolean", default=False),
            field("special_assumptions", "Special Assumptions adopted", "library", options_key="special_assumption",
                  visible_if={"field": "summary.has_special_assumptions", "op": "eq", "value": True},
                  help_text="Pick each that applies, or Custom; fill in every [blank]."),
        ],
    },
    {
        "key": "inspection",
        "label": "Inspection",
        "stage": "inspection",
        "order": 5,
        "fields": [
            field("inspection_booked_at", "Booked for", "datetime", calculated=True,
                  help_text="From the Scheduling stage."),
            field("inspection_date", "Inspection Date", "date", required=True),
            field("inspection_type", "Inspection Type", "select", required=True, options_key="inspection_type"),
            field("roof", "Roof", "select", options_key="roof"),
            field("external_walls", "External Walls", "select", options_key="external_walls"),
            field("structure", "Structure", "select", options_key="structure"),
            field("flooring", "Flooring", "multiselect", options_key="flooring"),
            field("walls", "Walls", "multiselect", options_key="walls_finish"),
            field("ceiling", "Ceiling", "multiselect", options_key="ceiling"),
            field("lighting", "Lighting", "multiselect", options_key="lighting"),
            field("electrical_services", "Electrical Services", "select", options_key="utility_status"),
            field("water", "Water", "select", options_key="utility_status"),
            field("sewerage", "Sewerage (Mains drainage)", "select", options_key="utility_status"),
            field("utilities_summary", "Utilities connection status", "text", calculated=True,
                  help_text="Built from the electricity, water and sewerage statuses, for the report."),
            field("air_conditioning", "Air Conditioning", "multiselect", options_key="air_conditioning"),
            field("occupancy_title", "Occupancy Title (floor)", "select", options_key="occupancy_title",
                  free_text=True),
            field("accommodation_details", "Accommodation", "multiselect",
                  options_key="accommodation_room", custom=True, visible_if=NOT_PLOT_BEARING),
            # Villas, custom villas, townhouses and duplexes: one block of rooms per storey (IN-05).
            field("floors_above_ground", "No. of floors", "number", visible_if=PLOT_BEARING,
                  help_text="Ground floor included: 1 is the ground floor only, 3 is G+2. Up to 6."),
            field("has_basement", "Basement", "boolean", default=False, visible_if=PLOT_BEARING),
            field("accommodation_by_storey", "Accommodation by storey", "storeys",
                  options_key="accommodation_room", custom=True, visible_if=PLOT_BEARING),
            field("occupancy", "Occupancy", "select", options_key="occupancy"),
            field("rent_if_any", "Rent if any (AED p.a.)", "decimal"),
            field("sale_price_if_any", "Sale Price if any (AED)", "decimal"),
            field("front_views", "Front Views", "text"),
            field("rear_views", "Rear Views", "text", visible_if=PLOT_BEARING),
            field("views_summary", "Views summary", "text", calculated=True,
                  help_text="Built from the front and rear views, for the report."),
            field("upgraded", "Upgraded", "boolean", default=False),
            field("upgrade_comment", "Upgrade / modification comment", "textarea",
                  visible_if={"field": "inspection.upgraded", "op": "eq", "value": True}),
            field("repairs", "Repairs (if any)", "textarea",
                  help_text="Starts with the standard wording; edit or replace it for this property."),
        ],
    },
    {"key": "photos", "label": "Photos", "stage": "inspection", "order": 6, "fields": []},
    # --- Valuation (valuer) ---------------------------------------------------------
    {
        "key": "location",
        "label": "Location & Description",
        "stage": "valuation",
        "order": 7,
        "fields": [
            field("property_status", "Property Status", "select", required=True, options_key="property_status"),
            field("built_about", "Built Year", "number", required=True,
                  help_text="Filled in from the Built Date; type it when there is no date."),
            field("built_date", "Built Date", "date",
                  help_text="Gives the exact age in years, months and days."),
            field("exact_age", "Age", "text", calculated=True,
                  help_text="Years and months at the valuation date, from the built date (else the built year); "
                            "the report prints the same."),
            field("developer", "Developer", "text"),
            field("remaining_economic_life", "Remaining economic life (years)", "number", calculated=True,
                  help_text="45 years less the property's age at the valuation date."),
            field("sub_community", "Sub Community", "library", options_key="sub_community"),
            field("location", "Location", "library", options_key="location"),
            field("amenities", "Amenities", "multiselect", options_key="amenities", custom=True),
            field("property_specification", "Property Specification", "library", options_key="property_specification"),
            field("property_condition", "Property Condition", "library", options_key="property_condition"),
        ],
    },
    {
        "key": "valuation",
        "label": "Valuation",
        "stage": "valuation",
        "order": 8,
        "fields": [
            field("interest_valued", "Interest Valued", "select", required=True, options_key="interest_valued"),
            field("lease_expiry", "Lease Expiry", "date",
                  visible_if={"field": "valuation.interest_valued", "op": "eq",
                              "value": "international_long_leasehold"}),
            field("acquisition_method", "Acquisition Method", "select", options_key="acquisition_method"),
            field("market_commentary", "Market Commentary", "library", options_key="market_commentary",
                  help_text="Written for this job; no approved library wording yet."),
            field("ground_elevation", "Sea Level (m)", "decimal", help_text="Elevation above sea level."),
            field("bua_sqm", "BUA (sqm)", "decimal", required=True, help_text="Up to 2 decimals, e.g. 125.75."),
            field("bua_sqft", "BUA (sqft)", "decimal", calculated=True),
            field("bua_source", "BUA Source", "select", options_key="area_source"),
            field("plot_area_sqm", "Plot Area (sqm)", "decimal", visible_if=PLOT_BEARING,
                  help_text="Up to 2 decimals, e.g. 418.06."),
            field("plot_area_sqft", "Plot Area (sqft)", "decimal", calculated=True, visible_if=PLOT_BEARING),
            field("plot_area_source", "Plot Area Source", "select", options_key="area_source",
                  visible_if=PLOT_BEARING),
            field("disclosure", "Disclosure", "library", required=True, options_key="disclosure",
                  help_text="Insert one of the standard statements, then edit if needed."),
            field("capacity_of_valuer", "Capacity of Valuer", "select", options_key="capacity_of_valuer",
                  default="external"),
            field("departures", "Departures", "textarea", default="None"),
            field("valuation_date", "Valuation Date", "date", required=True,
                  help_text="Usually the inspection date."),
            field("report_date", "Report Date", "date", required=True,
                  help_text="The date printed on the report."),
            field("basis_of_valuation", "Basis of Valuation", "select", required=True,
                  options_key="basis_of_valuation", default="market_value"),
            field("valuation_approaches", "Valuation Approach", "multiselect", required=True,
                  options_key="valuation_approach"),
            field("valuation_commentary", "Valuation Commentary", "library", options_key="valuation_commentary",
                  help_text="Filled in for the property type; edit it for this job."),
            # One commentary box, filled in for the property type (QA #16); the old
            # per-type boxes are gone from the form, and still print if they hold text.
            field("market_value", "Market Value (AED)", "decimal", required=True),
            field("market_value_rate_per_sqft", "Market Value rate (AED/sqft)", "decimal", calculated=True,
                  help_text="= Market Value ÷ BUA sqft"),
            field("avm_deviation_reason", "Reason the Market Value differs from the AVM", "textarea", required=True,
                  visible_if={"field": "avm.over_threshold", "op": "is_true"},
                  help_text="Needed when the Market Value is more than the firm's threshold away from the AVM's "
                            "suggested value. Kept on the job for the reviewer; not printed in the report."),
            field("market_rent", "Market Rent (AED p.a.)", "text",
                  help_text="One figure (40,000) or a range (30,000-50,000)."),
            field("reinstatement_note", "Reinstatement cost", "library", options_key="reinstatement",
                  help_text="Section 4.5. Pick the wording for the property type and edit it. [●] is filled "
                            "from the Reinstatement Value. Left blank, the property type's wording is used."),
            field("reinstatement_value", "Reinstatement Value (AED)", "decimal", visible_if=PLOT_BEARING,
                  help_text="Fills the [●] in the villa / townhouse wording."),
            field("material_valuation_uncertainty", "Special Note", "boolean", default=False,
                  help_text="Section 7.2: material valuation uncertainty or another risk the reader should know."),
            field("material_valuation_uncertainty_note", "Special Note text", "library", options_key="special_note",
                  visible_if={"field": "valuation.material_valuation_uncertainty", "op": "eq", "value": True}),
        ],
    },
    {"key": "documents", "label": "Documents", "stage": "valuation", "order": 9, "fields": []},
    {"key": "evidence", "label": "Evidence", "stage": "valuation", "order": 10, "fields": []},
    # Sending for review, the reviewer's sign-off, the counter-signature,
    # issuing and sending to the bank, all in one place.
    {"key": "review", "label": "Review & Send", "stage": "review", "order": 11, "fields": []},
]

# The include-in-report step (on leaving the Valuation stage) lists every
# field of the Setup, Inspection and Valuation tabs. What a bank report must
# carry (client, references, applicant, address, the team, dates, basis,
# Market Value) is always in; calculated fields follow the fields they are
# worked out from; the valuer may leave out anything else
# (apps.reports.context honours the keys). Marked on each field as `report`
# ("always" / "derived" / "optional") and `report_optional`.
REPORT_ALWAYS = {
    "instructions": {"purpose", "bank", "client_name", "billing_address", "date_of_instruction",
                     "registered_valuer"},
    "address": {
        "unit_number", "building_name", "community_name", "applicant_name",
        "title_doc_type", "title_doc_property_no", "title_doc_plot_no", "title_doc_municipality_no",
        "title_doc_building_no", "title_doc_building_name", "title_doc_community_name", "title_doc_emirate",
    },
    "checklist": {"inspected_by", "valuer", "peer_reviewer"},
    "summary": {"property_category", "no_of_bedrooms"},
    "inspection": {"inspection_date", "inspection_type"},
    "location": {"property_status"},
    "valuation": {"valuation_date", "basis_of_valuation", "valuation_approaches", "market_value", "disclosure"},
}
REPORT_TABS = ("instructions", "address", "checklist", "summary", "inspection", "location", "valuation")
# Internal to the job: never printed, and not offered in the include-in-report step.
REPORT_INTERNAL = {"valuation": {"avm_deviation_reason"}}
REPORT_OPTIONAL: dict[str, list[str]] = {}
for _tab in TABS:
    _tab.setdefault("groups", [])
    for _field in _tab["fields"]:
        if _field["key"] in REPORT_INTERNAL.get(_tab["key"], ()):
            _field["report"] = "internal"
            _field["report_optional"] = False
            continue
        if _field["calculated"]:
            _field["report"] = "derived"
        elif _field["key"] in REPORT_ALWAYS.get(_tab["key"], ()) or _tab["key"] not in REPORT_TABS:
            _field["report"] = "always"
        else:
            _field["report"] = "optional"
            REPORT_OPTIONAL.setdefault(_tab["key"], []).append(_field["key"])
        _field["report_optional"] = _field["report"] == "optional"

# The workspace groups its tabs under these stages. Filling in a stage's tabs
# lets Next move the job on (transitions.advance_stage); nothing is locked by stage.
STAGES = [
    {"key": "setup", "label": "Setup"},
    {"key": "scheduling", "label": "Scheduling"},
    {"key": "inspection", "label": "Inspection"},
    {"key": "valuation", "label": "Valuation"},
    {"key": "review", "label": "Review & Send"},
]


# Tooltips for the fields above without their own help text: every field
# explains itself on hover rather than with text on the screen.
TOOLTIPS = {
    "purpose": "Why the valuation is needed; it shapes the report's reliance wording.",
    "bank": "The bank instructing us, from the Bank master.",
    "client_name": "The organisation or person the report is addressed to.",
    "bayut_internal_reference_no": "Our reference, generated when the job is created.",
    "date_time_request_received": "When the bank's request arrived; turnaround is measured from here.",
    "date_of_instruction": "The date on the bank's instruction.",
    "contact_number": "Number to call to arrange access.",
    "coi_confirmed": "Who answered the conflict of interest check, and when.",
    "unit_number": "Unit or villa number as on the ground.",
    "community_name": "Master community, e.g. Dubai Marina or JVC.",
    "latitude": "From Google Maps (decimal degrees). Drives the report map and GPS.",
    "longitude": "From Google Maps (decimal degrees). Drives the report map and GPS.",
    "applicant_name": "Who applied to the bank. One per line if several.",
    "ownership_name": "Owner(s) as per the title document. One per line if several.",
    "title_doc_type": "The ownership document provided; upload it here.",
    "title_deed_no": "The title deed's own number, exactly as on the deed.",
    "oqood_no": "The Oqood (pre-registration) number, exactly as on the document.",
    "title_doc_property_no": "Property number exactly as on the document.",
    "title_doc_plot_no": "Plot number exactly as on the document.",
    "title_doc_municipality_no": "Municipality number exactly as on the document.",
    "title_doc_building_no": "Building number exactly as on the document.",
    "title_doc_emirate": "Emirate as on the document.",
    "organisation_name": "The bank or client on this job.",
    "contact_name": "Person to call to book the inspection.",
    "call_status": "How the last call went.",
    "inspected_by": "Who inspects the property.",
    "valuer": "Who prepares the valuation.",
    "peer_reviewer": "Second valuer who reviews and signs off the report.",
    "makani_photo": "Whether a photo of the Makani plate was taken.",
    "dewa_photo": "Whether a photo of the DEWA meter/number was taken.",
    "newly_handed_over": "Handed over by the developer recently, typically unoccupied.",
    "interest_valued": "The legal interest being valued; inserts its report wording.",
    "lease_expiry": "When the long leasehold ends.",
    "acquisition_method": "How the owner acquired the property.",
    "makani_number": "Dubai geo-address number on the building plate.",
    "dewa_number": "DEWA premises number.",
    "information_provided": "Documents we were given; listed in the report.",
    "property_floor_no": "Floor the unit is on.",
    "no_of_bedrooms": "Number of bedrooms.",
    "property_category": "Drives which fields, wording and comparables apply.",
    "parking": "Whether the unit has allocated parking.",
    "no_of_parkings": "Allocated parking spaces.",
    "bua_sqft": "Built-up area converted from sqm (x 10.76391).",
    "bua_source": "Which document the BUA comes from. An SPA area is stated as assumed correct.",
    "plot_area_sqft": "Plot area converted from sqm (x 10.76391).",
    "plot_area_source": "Which document the plot area comes from.",
    "capacity_of_valuer": "External unless stated otherwise (RICS requirement).",
    "departures": "Any departure from the Red Book; normally None.",
    "has_special_assumptions": "Whether the valuation relies on special assumptions.",
    "inspection_date": "Date of the site visit.",
    "inspection_type": "Full, desktop or drive-by; changes the report's wording.",
    "roof": "Roof construction.",
    "external_walls": "External wall finish.",
    "structure": "Main structural frame.",
    "flooring": "Floor finishes seen.",
    "walls": "Internal wall finishes seen.",
    "ceiling": "Ceiling finishes seen.",
    "lighting": "Lighting types seen.",
    "electrical_services": "Whether electricity is connected.",
    "water": "Whether water is connected.",
    "sewerage": "Whether mains drainage is connected.",
    "air_conditioning": "Type of cooling.",
    "occupancy_title": "Floor or level the accommodation is on. Pick one, or type any floor, e.g. 23rd.",
    "accommodation_details": "Rooms in the unit, as listed in the report.",
    "has_basement": "Whether the property has a basement.",
    "accommodation_by_storey": "Rooms on each floor (villas, townhouses, duplexes and custom villas).",
    "occupancy": "Who occupies the property now.",
    "rent_if_any": "Current rent, if tenanted.",
    "sale_price_if_any": "Agreed sale price, if any.",
    "front_views": "What the front of the property looks onto.",
    "rear_views": "What the rear of the property looks onto.",
    "upgraded": "Whether the unit was upgraded or modified from the developer's specification.",
    "upgrade_comment": "What was upgraded or modified.",
    "property_status": "Complete or under construction.",
    "built_about": "Year the building was completed.",
    "developer": "Who built the project.",
    "sub_community": "Sub-community paragraph for the report; editable for this job.",
    "location": "Location paragraph for the report; editable for this job.",
    "amenities": "Communal amenities available.",
    "property_specification": "Inserts the matching specification paragraph.",
    "property_condition": "Inserts the matching condition paragraph.",
    "basis_of_valuation": "Normally Market Value.",
    "valuation_approaches": "Normally the market approach, comparable method.",
    "market_value": "The valuer's opinion of value; shown in figures and words on the report.",
    "material_valuation_uncertainty_note": "Wording for the special note (RICS VPS 3 / VPGA 10).",
}
for _tab in TABS:
    for _field in _tab["fields"]:
        if not _field["help_text"]:
            _field["help_text"] = TOOLTIPS.get(_field["key"], "")


def get_tab(key: str) -> dict:
    for tab in TABS:
        if tab["key"] == key:
            return tab
    raise KeyError(key)


def where(tab_key: str) -> str:
    """'Setup › Summary': how a missing item is placed for the user."""
    tab = get_tab(tab_key)
    stage = next(s["label"] for s in STAGES if s["key"] == tab["stage"])
    return f"{stage} › {tab['label']}"


def stage_tabs(stage: str) -> list[str]:
    return [tab["key"] for tab in TABS if tab["stage"] == stage]


def serialize_config() -> list:
    """What the frontend fetches to render the form (CLAUDE.md §8:
    "config-driven field definitions ... shared by UI and validation")."""
    return TABS
