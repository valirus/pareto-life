KAPPA = (1.0, 0.4, 0.1)


def slopes(priority: int) -> tuple[float, float, float]:
    w = priority / 5.0
    return (w * KAPPA[0], w * KAPPA[1], w * KAPPA[2])


def utility(x: float, m: int, q: int, M: int, priority: int) -> float:
    x = max(0.0, min(float(x), float(M)))
    s1, s2, s3 = slopes(priority)
    if x <= m:
        return s1 * x
    if x <= q:
        return s1 * m + s2 * (x - m)
    return s1 * m + s2 * (q - m) + s3 * (x - q)


def supporting_lines(m: int, q: int, priority: int) -> list[tuple[float, float]]:
    """Returns (slope, intercept) for the 3 upper-bound lines t <= a*x + b."""
    s1, s2, s3 = slopes(priority)
    return [
        (s1, 0.0),
        (s2, (s1 - s2) * m),
        (s3, (s1 - s2) * m + (s2 - s3) * q),
    ]


def utility_from_lines(x: float, m: int, q: int, priority: int) -> float:
    return min(a * x + b for a, b in supporting_lines(m, q, priority))


def is_concave(values: list[float]) -> bool:
    diffs = [values[i + 1] - values[i] for i in range(len(values) - 1)]
    second = [diffs[i + 1] - diffs[i] for i in range(len(diffs) - 1)]
    return all(v <= 1e-9 for v in second)
