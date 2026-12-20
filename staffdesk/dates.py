"""Turn phrases such as "11 to 15 January" or "the 12th" into dates. Pure code, no model."""
import re
from datetime import date, timedelta

MONTHS = {m: i for i, names in enumerate(["jan january", "feb february", "mar march", "apr april", "may", "jun june", "jul july",
          "aug august", "sep sept september", "oct october", "nov november", "dec december"], 1) for m in names.split()}
DAYS = {d: i for i, names in enumerate(["mon monday", "tue tues tuesday", "wed wednesday", "thu thurs thursday", "fri friday", "sat saturday", "sun sunday"]) for d in names.split()}
M = "(" + "|".join(sorted(MONTHS, key=len, reverse=True)) + r")\b"
D = r"\b(\d{1,2})(?:st|nd|rd|th)?"
SEP = r"\s*(?:to|until|till|through|and|-|–)\s*"
Y = r"(?:,?\s*(20\d\d))?"


def _make(day, month, year, today):
    try:
        if year:
            return date(int(year), month, int(day))
        d = date(today.year, month, int(day))
        return d if d >= today else date(today.year + 1, month, int(day))
    except ValueError:
        return None


def parse_range(text: str, today: date, previous: tuple[date, date] | None = None) -> tuple[date, date] | None:
    t = text.lower()
    if m := re.search(r"(20\d\d-\d\d-\d\d)(?:" + SEP + r"(20\d\d-\d\d-\d\d))?", t):
        try:
            a = date.fromisoformat(m[1]); return _ordered(a, date.fromisoformat(m[2]) if m[2] else a)
        except ValueError:
            return None
    if m := re.search(D + r"\s*(?:of\s+)?" + M + Y + SEP + D + r"\s*(?:of\s+)?" + M + Y, t):
        a = _make(m[1], MONTHS[m[2]], m[3] or m[6], today)
        return a and _ordered(a, _make(m[4], MONTHS[m[5]], m[6], a))
    if m := re.search(D + SEP + D + r"\s*(?:of\s+)?" + M + Y, t):
        a = _make(m[1], MONTHS[m[3]], m[4], today)
        return a and _ordered(a, _make(m[2], MONTHS[m[3]], a.year, today))
    if m := re.search(M + r"\s*" + D + r"(?:" + SEP + D + r")?" + Y, t):
        a = _make(m[2], MONTHS[m[1]], m[4], today)
        return a and _ordered(a, _make(m[3], MONTHS[m[1]], a.year, today) if m[3] else a)
    if m := re.search(D + r"\s*(?:of\s+)?" + M + Y, t):
        a = _make(m[1], MONTHS[m[2]], m[3], today)
        if a and previous:
            return _change(t, a, previous)
        return a and (a, a)
    if previous and (m := re.search(r"\bthe " + D + r"\b", t) or re.search(r"\b(\d{1,2})(?:st|nd|rd|th)\b", t)):
        base = previous[1] if _is_end(t) else previous[0]
        try:
            return _change(t, base.replace(day=int(m[1])), previous)
        except ValueError:
            return None
    if "day after tomorrow" in t:
        d = today + timedelta(2); return d, d
    if "tomorrow" in t:
        d = today + timedelta(1); return d, d
    if "today" in t:
        return today, today
    if "next week" in t:
        d = today + timedelta(7 - today.weekday()); return d, d + timedelta(4)
    if m := re.search(r"\b(" + "|".join(sorted(DAYS, key=len, reverse=True)) + r")\b", t):
        d = today + timedelta((DAYS[m[1]] - today.weekday() - 1) % 7 + 1); return d, d
    return None


def _is_end(t):
    return bool(re.search(r"\b(end|until|till|back|return|finish)", t))


def _change(t, d, previous):
    """Apply a "what if" to the dates already being discussed."""
    start, end = previous
    if re.search(r"\b(back|return)", t):
        return _ordered(start, d - timedelta(1))
    if _is_end(t):
        return _ordered(start, d)
    if re.search(r"\b(start|begin|leave on|from)\b", t):
        return _ordered(d, end)
    return d, d


def _ordered(a, b):
    return (a, b) if a and b and a <= b and (b - a).days <= 366 else None


_WHEN = re.compile(r"\b(?:that |which )?(?:applied |was in force )?(?:last|in|during|since|back in)\s+(?:" + M + Y + r"|20\d\d\b|(?<=last )year\b)", re.I)


def without_when(text: str) -> str:
    """The question minus its date phrase, which picks the policy version but would blur the search."""
    return re.sub(r"\s+([?.!])", r"\1", _WHEN.sub("", text)).strip()


def parse_as_of(text: str, today: date) -> date:
    """Which day's policy is being asked about? "last March" is the most recent past March."""
    t = text.lower()
    if m := re.search(r"\b(?:last|in|during|since|back in)\s+" + M + Y, t):
        month = MONTHS[m[1]]
        if m[2]:
            return date(int(m[2]), month, 15)
        if "last" in m[0]:
            return date(today.year - (month >= today.month), month, 15)
    if m := re.search(r"\bin (20\d\d)\b", t):
        return min(date(int(m[1]), 12, 31), today)
    return today - timedelta(365) if "last year" in t else today
