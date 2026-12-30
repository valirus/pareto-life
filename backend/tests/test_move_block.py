from app.services.shift_service import move_block


def test_move_never_overlaps():
    blocks = [{"activity_id": 1, "start_min": s, "end_min": s + 60, "day": 0} for s in (480, 540, 600)]
    result, moved = move_block(blocks, 0, 540, 600)
    assert moved == 2
    assert all(a["end_min"] <= b["start_min"] for a, b in zip(result, result[1:]))
