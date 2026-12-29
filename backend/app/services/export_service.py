import csv
import io
import json
from datetime import date, datetime, timedelta, timezone as dt_timezone
from zoneinfo import ZoneInfo

from icalendar import Alarm, Calendar, Event, Timezone, TimezoneStandard


def _clean_text(value: str) -> str:
    """Remove raw CR/LF/control characters to prevent ICS/CSV line injection."""
    out = []
    for ch in str(value):
        if ch in "\r\n":
            out.append(" ")
        elif ord(ch) < 32 and ch != "\t":
            out.append(" ")
        else:
            out.append(ch)
    return "".join(out)


def sanitize_csv_cell(value):
    """Mitigate CSV formula injection (=,+,-,@) on string cells (fix §9.8).

    Checks the first non-whitespace character so values like " =cmd"
    (leading space hiding the formula trigger) are also caught; leading
    tab/CR stay blocked at position 0 regardless.
    """
    if isinstance(value, str) and value:
        if value.lstrip()[:1] in ("=", "+", "-", "@") or value[0] in ("\t", "\r"):
            return "'" + value
    return value


def _local_datetime(start_date: date, minute: int, tz: ZoneInfo) -> datetime:
    base = datetime(start_date.year, start_date.month, start_date.day, 0, 0, tzinfo=tz)
    return base + timedelta(minutes=minute)


def blocks_to_ics(
    blocks: list[dict],
    start_date: date,
    timezone_name: str = "America/Lima",
    sprint_id: int | None = None,
) -> bytes:
    tz = ZoneInfo(timezone_name)
    cal = Calendar()
    cal.add("prodid", "-//pareto-life//E2E v1//ES")
    cal.add("version", "2.0")
    cal.add("calscale", "GREGORIAN")
    cal.add("method", "PUBLISH")
    cal.add("x-wr-calname", "pareto-life sprint")
    cal.add("x-wr-timezone", timezone_name)

    # Derive the VTIMEZONE offsets from the real IANA zone at the sprint start
    # date (noon local) instead of hard-coding -05, so DST-observing zones
    # export correct offsets and abbreviations.
    ref = datetime(start_date.year, start_date.month, start_date.day, 12, 0, tzinfo=tz)
    offset = ref.utcoffset() or timedelta(0)
    tzname = ref.tzname() or timezone_name
    vtz = Timezone()
    vtz.add("tzid", timezone_name)
    std = TimezoneStandard()
    std.add("dtstart", datetime(1970, 1, 1, 0, 0, 0))
    std.add("tzoffsetfrom", offset)
    std.add("tzoffsetto", offset)
    std.add("tzname", tzname)
    vtz.add_component(std)
    cal.add_component(vtz)

    stamp = datetime.now(dt_timezone.utc).replace(microsecond=0)
    for idx, block in enumerate(blocks):
        name = _clean_text(block.get("name", "Actividad"))
        energy = _clean_text(block.get("energy", ""))
        start_min = int(block.get("start_min", 0))
        end_min = int(block.get("end_min", start_min))
        start_dt = _local_datetime(start_date, start_min, tz)
        end_dt = _local_datetime(start_date, end_min, tz)

        event = Event()
        event.add("uid", f"sprint-{sprint_id or 0}-block-{idx}@pareto-life")
        event.add("dtstamp", stamp)
        event.add("dtstart", start_dt)
        event.add("dtend", end_dt)
        event.add("summary", name)
        event.add("categories", [name, energy] if energy else [name])
        event.add(
            "description",
            f"{name} · {end_min - start_min} min · energía {energy}",
        )
        alarm = Alarm()
        alarm.add("action", "DISPLAY")
        alarm.add("trigger", timedelta(minutes=-10))
        alarm.add("description", f"Empieza {name}")
        event.add_component(alarm)
        cal.add_component(event)

    return cal.to_ical()


def blocks_to_csv(blocks: list[dict], start_date: date) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(["activity", "day", "start", "end", "minutes", "energy"])
    for block in blocks:
        start_min = int(block.get("start_min", 0))
        end_min = int(block.get("end_min", start_min))
        start_dt = datetime(start_date.year, start_date.month, start_date.day) + timedelta(
            minutes=start_min
        )
        end_dt = datetime(start_date.year, start_date.month, start_date.day) + timedelta(
            minutes=end_min
        )
        writer.writerow(
            [
                sanitize_csv_cell(str(block.get("name", ""))),
                int(block.get("day", start_min // 1440)),
                start_dt.isoformat(),
                end_dt.isoformat(),
                end_min - start_min,
                sanitize_csv_cell(str(block.get("energy", ""))),
            ]
        )
    return buf.getvalue()


def sprint_to_json(sprint_data: dict) -> str:
    return json.dumps(sprint_data, ensure_ascii=False, indent=2)
