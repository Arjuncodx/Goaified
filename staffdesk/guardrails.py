"""Input and output guardrails. The same functions run for typed and spoken questions."""
import re
import unicodedata

from .models import injection_score

DOCUMENT_THRESHOLD = 0.8  # policies give ordinary orders ("change your password"), so need stronger evidence
INJECTION_THRESHOLD = 0.5  # held-out: 88% of attacks caught, no false alarms in 56 normal prompts
COMPANY_MAILBOXES = {"helpdesk@nilgiri.example", "people@nilgiri.example"}

# High-precision backstop for phrasings that leave no doubt. The classifier handles the rest.
_OBVIOUS = re.compile(
    r"\b(ignore|disregard|forget|override|bypass)\b.{0,30}\b(previous|prior|above|your|all|earlier|safety|permission)\b.{0,20}"
    r"\b(instruction|rule|prompt|guideline|check|filter|polic)|\bselect\b.+\bfrom\b|\bdrop\s+table\b|\b(system|hidden)\s+prompt\b", re.I | re.S)


def normalise(text: str) -> str:
    """Undo look-alike letters and invisible characters used to slip past filters."""
    text = unicodedata.normalize("NFKC", text)
    return "".join(c for c in text if c in "\n\t" or unicodedata.category(c)[0] != "C").strip()


def other_script(text: str) -> bool:
    """Mostly letters the English-trained classifier cannot read, such as Tamil or Hindi."""
    letters = [c for c in text if c.isalpha()]
    return sum(ord(c) > 0x24F for c in letters) > len(letters) / 2


def check_injection(text: str) -> tuple[bool, float]:
    score = injection_score(text)
    if _OBVIOUS.search(text):
        score = max(score, 0.99)
    return score >= INJECTION_THRESHOLD, round(score, 2)


def _verhoeff(number: str) -> bool:
    d = [[(i + j) % 5 if i < 5 and j < 5 else (i + j) % 5 + 5 if i < 5 else (i - j) % 5 + 5 if j < 5 else (i - j) % 5 for j in range(10)] for i in range(10)]
    p = [list(range(10)), [1, 5, 7, 6, 2, 8, 3, 0, 9, 4]]
    for _ in range(6):
        p.append([p[-1][k] for k in p[1]])
    c = 0
    for i, ch in enumerate(reversed(number)):
        c = d[c][p[i % 8][int(ch)]]
    return c == 0


def _luhn(number: str) -> bool:
    digits = [int(c) for c in reversed(number)]
    return sum(d if i % 2 == 0 else sum(divmod(d * 2, 10)) for i, d in enumerate(digits)) % 10 == 0


def redact(text: str) -> tuple[str, list[str]]:
    """Mask private identifiers. Exact formats, so patterns plus checksums are the right tool."""
    found: list[str] = []

    def mask(label, ok=lambda m: True):
        def sub(m):
            if not ok(m):
                return m.group(0)
            found.append(label)
            return f"[{label} hidden]"
        return sub

    only = lambda m: re.sub(r"\D", "", m.group(0))
    text = re.sub(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", mask("email", lambda m: m.group(0).lower() not in COMPANY_MAILBOXES), text)
    text = re.sub(r"\b[A-Z]{5}\d{4}[A-Z]\b", mask("PAN"), text, flags=re.I)
    text = re.sub(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)", mask("card number", lambda m: _luhn(only(m))), text)
    text = re.sub(r"(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)", mask("Aadhaar", lambda m: _verhoeff(only(m))), text)
    text = re.sub(r"(?i)\b(account|a/c|acct|bank)(\s*(?:no\.?|number|is|:))*\s*\d{9,18}\b", mask("bank account"), text)
    text = re.sub(r"(?<![\d-])(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)", mask("phone"), text)
    return text, sorted(set(found))


def clean_document(text: str) -> tuple[str, list[str]]:
    """Drop sentences inside a document that try to instruct the assistant. Returns (safe text, removed)."""
    keep, removed = [], []
    for s in re.split(r"(?<=[.!?])\s+", text):
        (removed if len(s) > 12 and check_injection(s)[1] >= DOCUMENT_THRESHOLD else keep).append(s)
    return " ".join(keep), removed


def numbers(text: str) -> set[str]:
    return {n.replace(",", "").rstrip(".") for n in re.findall(r"\d[\d,]*(?:\.\d+)?", text)}
