from app.optimizer.capacity import G_WEEK, saturation, useful_capacity
from app.optimizer.utility import (
    is_concave,
    slopes,
    supporting_lines,
    utility,
    utility_from_lines,
)


def test_utility_slopes_concave_and_exact_linearization():
    m, q, M, p = 100, 300, 500, 4
    s1, s2, s3 = slopes(p)
    assert s1 > s2 > s3 > 0
    for x in [0, 1, 50, 100, 101, 250, 300, 301, 450, 500]:
        u = utility(x, m, q, M, p)
        lines = utility_from_lines(x, m, q, p)
        assert abs(u - lines) < 1e-9


def test_concavity_finite_differences():
    vals = [utility(x, 100, 300, 500, 3) for x in range(0, 501, 10)]
    assert is_concave(vals)
    assert vals[0] == 0
    assert all(vals[i + 1] > vals[i] for i in range(len(vals) - 1))


def test_capacity_buffer_over_g_minus_h():
    cap = useful_capacity(10, 0)
    assert cap.U == 9072
    assert cap.U_d == int((1440 - 0) * 0.9)
    cap2 = useful_capacity(10, 700)
    assert cap2.U == int((10080 - 700) * 0.9)
    assert cap2.U != int(10080 * 0.9)
    sat = saturation(10025, cap)
    assert sat["excess_min"] == 953
    assert sat["saturated"] is True
    assert G_WEEK == 10080
