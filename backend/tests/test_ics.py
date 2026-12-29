from datetime import date
from zoneinfo import ZoneInfo

from icalendar import Calendar
from sqlalchemy import select

from app.models.sprint import Sprint
from app.models.user import User
from app.services.export_service import (
    blocks_to_csv,
    blocks_to_ics,
    sanitize_csv_cell,
)

SAMPLE_BLOCKS = [
    {
        "name": "Dormir",
        "day": 0,
        "start_min": 23 * 60,
        "end_min": 1440 + 7 * 60,
        "energy": "low",
    },
    {
        "name": "Deep Work, revisión; foco",
        "day": 1,
        "start_min": 1440 + 6 * 60,
        "end_min": 1440 + 8 * 60,
        "energy": "high",
    },
]


def test_ics_rfc5545_structure_vtimezone_and_valarm():
    raw = blocks_to_ics(SAMPLE_BLOCKS, date(2026, 1, 5), "America/Lima", sprint_id=7)
    text = raw.decode("utf-8")
    assert text.startswith("BEGIN:VCALENDAR\r\n")
    assert text.rstrip().endswith("END:VCALENDAR")
    assert "VERSION:2.0" in text
    assert "BEGIN:VTIMEZONE" in text
    assert "TZID:America/Lima" in text
    assert "TZOFFSETFROM:-0500" in text
    assert "TZOFFSETTO:-0500" in text

    cal = Calendar.from_ical(raw)
    events = [c for c in cal.walk() if c.name == "VEVENT"]
    alarms = [c for c in cal.walk() if c.name == "VALARM"]
    assert len(events) == 2
    assert len(alarms) == 2

    first = events[0]
    assert str(first["summary"]) == "Dormir"
    assert first["dtstart"].dt == first["dtstart"].dt.replace(
        year=2026, month=1, day=5, hour=23, minute=0, tzinfo=ZoneInfo("America/Lima")
    )
    # End is next local day 07:00
    assert first["dtend"].dt == first["dtend"].dt.replace(
        year=2026, month=1, day=6, hour=7, minute=0, tzinfo=ZoneInfo("America/Lima")
    )
    assert str(alarms[0]["ACTION"]) == "DISPLAY"
    assert "TRIGGER" in alarms[0]
    # categories include name + energy
    cats = first.get("categories")
    assert cats is not None
    # second event summary preserved with special punctuation
    assert "Deep Work, revisión; foco" in str(events[1]["summary"])


def test_ics_crlf_injection_sanitized():
    malicious = "Estudio\r\nBEGIN:VEVENT\r\nEND:VEVENT\n<script>alert(1)</script>"
    raw = blocks_to_ics(
        [{"name": malicious, "day": 0, "start_min": 600, "end_min": 660, "energy": "high"}],
        date(2026, 1, 5),
        "America/Lima",
        sprint_id=3,
    )
    cal = Calendar.from_ical(raw)
    events = [c for c in cal.walk() if c.name == "VEVENT"]
    assert len(events) == 1
    summary = str(events[0]["summary"])
    assert "<script>alert(1)</script>" in summary
    # No forged extra VEVENT property lines from CRLF injection
    text = raw.decode("utf-8")
    assert text.split("\r\n").count("BEGIN:VEVENT") == 1
    assert "BEGIN:VEVENT" in summary
    assert "  BEGIN:VEVENT  " in summary


def test_csv_formula_injection_mitigated():
    for prefix in ("=", "+", "-", "@", "\t", "\r"):
        assert sanitize_csv_cell(prefix + "cmd") == "'" + prefix + "cmd"
    assert sanitize_csv_cell("normal") == "normal"
    assert sanitize_csv_cell(5) == 5


def test_csv_formula_injection_leading_whitespace_blocked():
    # fix §9.8: leading whitespace must not hide the formula trigger
    for value in (" =cmd", " +cmd", " -cmd", " @cmd", "\t=cmd", "  =HYPERLINK(A1)"):
        assert sanitize_csv_cell(value) == "'" + value
    assert sanitize_csv_cell("normal value") == "normal value"
    assert sanitize_csv_cell("42 min") == "42 min"


def test_ics_vtimezone_offsets_derived_from_zoneinfo():
    # fix §9.x: VTIMEZONE offsets come from ZoneInfo at start_date, not fixed -05
    raw = blocks_to_ics(SAMPLE_BLOCKS, date(2026, 7, 6), "America/New_York", sprint_id=11)
    text = raw.decode("utf-8")
    assert "TZID:America/New_York" in text
    assert "TZOFFSETFROM:-0400" in text  # EDT in July
    assert "TZOFFSETTO:-0400" in text
    assert "TZNAME:EDT" in text

    raw2 = blocks_to_ics(SAMPLE_BLOCKS, date(2026, 1, 5), "America/Lima", sprint_id=12)
    text2 = raw2.decode("utf-8")
    assert "TZID:America/Lima" in text2
    assert "TZOFFSETFROM:-0500" in text2
    assert "TZOFFSETTO:-0500" in text2
    assert "TZNAME:-05" in text2

    evil = [
        {"name": "=cmd|' /C calc'!A0", "day": 0, "start_min": 600, "end_min": 630, "energy": "+high"},
        {"name": "Normal", "day": 0, "start_min": 630, "end_min": 660, "energy": "medium"},
    ]
    out = blocks_to_csv(evil, date(2026, 1, 5))
    lines = out.split("\r\n")
    assert lines[0] == "activity,day,start,end,minutes,energy"
    assert lines[1].startswith("'=cmd")
    assert ",'+high," in lines[1] or ",'+high" in lines[1]
    assert lines[2].startswith("Normal,")


def _create_sprint(db_session, user_id: int, blocks: list[dict]) -> int:
    sprint = Sprint(
        user_id=user_id,
        start_date=date(2026, 1, 5),
        timezone="America/Lima",
        status="active",
        blocks_json=blocks,
        deliverables_json=[],
    )
    db_session.add(sprint)
    db_session.commit()
    db_session.refresh(sprint)
    return sprint.id


def test_export_endpoints_and_user_isolation(client, auth_headers, db_session):
    h_a = auth_headers("alice@example.com")
    h_b = auth_headers("bob@example.com")

    # resolve user A id
    r = client.get("/api/auth/me", headers=h_a)
    assert r.status_code == 200
    user_a_id = r.json()["id"]
    sprint_id = _create_sprint(db_session, user_a_id, SAMPLE_BLOCKS)

    # ICS download
    r = client.get(f"/api/sprints/{sprint_id}/export.ics", headers=h_a)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/calendar")
    assert "attachment" in r.headers["content-disposition"]
    assert r.content.startswith(b"BEGIN:VCALENDAR")
    cal = Calendar.from_ical(r.content)
    assert len([c for c in cal.walk() if c.name == "VEVENT"]) == 2

    # CSV download
    r = client.get(f"/api/sprints/{sprint_id}/export.csv", headers=h_a)
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    body = r.content.decode("utf-8")
    assert "Dormir" in body
    assert "Deep Work" in body

    # JSON download
    r = client.get(f"/api/sprints/{sprint_id}/export.json", headers=h_a)
    assert r.status_code == 200
    payload = r.json()
    assert payload["sprint"]["id"] == sprint_id
    assert len(payload["blocks"]) == 2

    # User B gets 404 with no bytes of A's plan (test #2)
    secret_marker = "Dormir"
    for ext in ("ics", "csv", "json"):
        r = client.get(f"/api/sprints/{sprint_id}/export.{ext}", headers=h_b)
        assert r.status_code == 404, ext
        assert secret_marker.encode() not in r.content
        assert b"Deep Work" not in r.content

    # Unauthenticated rejected
    for ext in ("ics", "csv", "json"):
        r = client.get(f"/api/sprints/{sprint_id}/export.{ext}")
        assert r.status_code in (401, 403)
