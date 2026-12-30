from app.services.shift_service import parse_shift, shift_blocks


def test_parse_shift():
    assert parse_shift("mueve todas las actividades 1 hora y media mas tarde") == 90
    assert parse_shift("adelanta todo media hora") == -30
    assert parse_shift("tengo clase 2 horas antes de cenar") is None


def test_fixed_events_do_not_move():
    blocks = [
        {"activity_id": 1, "start_min": 480, "end_min": 540, "day": 0},
        {"activity_id": 0, "start_min": 600, "end_min": 660, "day": 0},
    ]
    assert [b["start_min"] for b in shift_blocks(blocks, 90)] == [570, 600]
