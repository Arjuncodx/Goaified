"""Leave arithmetic. Tested code decides; a language model never calculates."""
from dataclasses import dataclass, field
from datetime import date, timedelta


def working_days(start: date, end: date, holidays: dict[date, str]) -> int:
    return sum(1 for i in range((end - start).days + 1)
               if (d := start + timedelta(i)).weekday() < 5 and d not in holidays)


@dataclass
class LeaveCheck:
    start: date
    end: date
    weekdays: int
    holidays: list[tuple[date, str]]
    days: int
    balance: float
    left_after: float
    notice: int
    notice_needed: int
    away: int
    team_limit: int
    problems: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.problems


def check_leave(start, end, today, balance, holidays, away, notice_over_days, notice_days, team_limit, overlaps=False) -> LeaveCheck:
    days = working_days(start, end, holidays)
    needed = notice_days if days > notice_over_days else 0
    notice = max(0, working_days(today + timedelta(1), start - timedelta(1), holidays))
    c = LeaveCheck(start, end, working_days(start, end, {}),
                   [(d, n) for d, n in sorted(holidays.items()) if start <= d <= end and d.weekday() < 5],
                   days, balance, balance - days, notice, needed, away, team_limit)
    if start < today:
        c.problems.append("The start date is in the past.")
    if days == 0:
        c.problems.append("There are no working days in that period, so no leave is needed.")
    if days > balance:
        c.problems.append(f"It needs {days} leave days and only {balance:g} are left.")
    if notice < needed:
        c.problems.append(f"It needs {needed} working days' notice and there are only {notice}.")
    if away >= team_limit:
        c.problems.append(f"{away} teammates are already away, and the team limit is {team_limit}. Your manager would have to agree first.")
    if overlaps:
        c.problems.append("You already have a leave request that overlaps these dates.")
    return c
