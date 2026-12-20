"""Rebuild data/company/*.csv. Fixed seed, so every machine gets identical files.

usage: python scripts/generate_company.py path/to/console-ai/tickets.csv
Ticket text comes from Console-AI/IT-helpdesk-synthetic-tickets (MIT); see data/README.md.
"""
import csv, random, re, sys
from datetime import date, timedelta
from pathlib import Path

R = random.Random(2026)
OUT = Path(__file__).parents[1] / "data" / "company"
TODAY = date(2026, 12, 20)
FIRST = "Aarav Ananya Arvind Bhavna Charan Deepa Dinesh Divya Farhan Gauri Harish Isha Jatin Kavya Kiran Lakshmi Manoj Naveen Neha Nikhil Pallavi Pranav Priya Rahul Rekha Rohan Sahana Sanjay Shreya Suresh Tara Uma Varun Vidya Yusuf Zara".split()
LAST = "Bose Chandran Das Fernandes George Gupta Iyer Joshi Khan Kulkarni Menon Mishra Nair Pillai Rao Reddy Shah Singh Thomas Verma".split()
# id, name, team, title, manager, role
FIXED = [("E100","Leela Krishnan","Leadership","Chief Operating Officer","","manager"),
 ("E101","Meera Nair","People","HR Manager","E100","hr"),
 ("E102","Asha Raman","Platform","Software Engineer","E103","employee"),
 ("E103","Vikram Shetty","Platform","Engineering Manager","E100","manager"),
 ("E104","Joseph Mathew","IT","IT Support Lead","E100","it"),
 ("E105","Ritu Saxena","Platform","QA Engineer","E103","employee"),
 ("E106","Imran Sheikh","Platform","DevOps Engineer","E103","employee"),
 ("E107","Nandini Rao","Finance","Finance Manager","E100","manager"),
 ("E108","Kabir Malhotra","Sales","Sales Manager","E100","manager"),
 ("E109","Sneha Patil","Design","Design Manager","E100","manager")]
MANAGER = {"People":"E101","Platform":"E103","IT":"E104","Finance":"E107","Sales":"E108","Design":"E109"}
TITLES = {"People":"HR Associate","Platform":"Software Engineer","IT":"Support Engineer","Finance":"Accountant","Sales":"Account Executive","Design":"Product Designer"}

def write(name, header, rows):
    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / name, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n"); w.writerow(header); w.writerows(rows)

people, names = [], {p[1] for p in FIXED}
for e, n, team, title, mgr, role in FIXED:
    people.append([e, n, team, title, mgr, role, date(2019, 1, 7) + timedelta(days=R.randrange(1800))])
for i in range(110, 160):
    while (n := f"{R.choice(FIRST)} {R.choice(LAST)}") in names: pass
    names.add(n); team = R.choice(list(MANAGER))
    joined = TODAY - timedelta(days=R.randrange(8, 40) if i >= 156 else R.randrange(200, 2400))  # four new joiners
    people.append([f"E{i}", n, team, TITLES[team], MANAGER[team], {"People":"hr","IT":"it"}.get(team, "employee"), joined])
write("employees.csv", ["emp_id","name","email","phone","team","title","manager_id","location","joined_on","role"],
  [[e, n, n.lower().replace(" ", ".") + "@nilgiri.example", f"+91 90000 {10000+int(e[1:]):05d}", t, ti, m, R.choice(["Bengaluru","Chennai","Pune","Remote"]), j, r] for e, n, t, ti, m, r, j in people])
write("payroll.csv", ["emp_id","annual_ctc_inr"], [[p[0], R.randrange(6, 40) * 100000] for p in people])

balances, requests = [], []
for e, *_, joined in people:
    months = 12 if joined < date(2026, 4, 1) else max(1, 12 - (joined.month - 4) % 12)
    for kind, full in (("annual", 18), ("sick", 10), ("casual", 6)):
        entitled = round(full * months / 12 * 2) / 2
        used = min(entitled, R.randrange(0, int(full * .8)) if months == 12 else 0)
        if e == "E102": used = {"annual": 10, "sick": 3, "casual": 2}[kind]
        if e in ("E105", "E112") and kind == "annual": used = entitled   # nothing left
        balances.append([e, kind, 2026, entitled, used])
requests += [["E106","annual","2027-01-13","2027-01-15",2,"approved"], ["E102","annual","2026-10-19","2026-10-20",2,"approved"],
             ["E105","annual","2027-02-08","2027-02-12",5,"approved"], ["E106","annual","2027-02-10","2027-02-11",2,"approved"]]
for p in R.sample([p for p in people if p[2] != "Platform"], 18):
    s = date(2026, 12, 21) + timedelta(days=7 * R.randrange(0, 9)); k = R.randrange(0, 4)
    requests.append([p[0], "annual", s, s + timedelta(days=k), k + 1, R.choice(["approved", "pending"])])
write("leave_balances.csv", ["emp_id","leave_type","leave_year","entitled","used"], balances)
write("leave_requests.csv", ["emp_id","leave_type","start_date","end_date","days","status"], requests)
write("holidays.csv", ["day","name"], [["2026-04-14","Tamil New Year"],["2026-05-01","Labour Day"],["2026-08-15","Independence Day"],["2026-10-02","Gandhi Jayanti"],["2026-10-20","Dussehra"],["2026-11-09","Deepavali holiday"],["2026-12-25","Christmas Day"],["2027-01-01","New Year's Day"],["2027-01-14","Pongal"],["2027-01-26","Republic Day"],["2027-03-22","Holi"],["2027-04-14","Tamil New Year"]])
models = ["Lenovo ThinkPad T14","Dell Latitude 7440","Apple MacBook Air M3","HP EliteBook 840"]
assets = []
for i, p in enumerate(people):
    got = max(p[6], date(2023, 3, 1)) + timedelta(days=3)
    assets.append([f"LT-{2000+i}", p[0], "laptop", models[0] if p[0] == "E102" else R.choice(models), got, got + timedelta(days=1095)])
    if R.random() < .4: assets.append([f"MN-{3000+i}", p[0], "monitor", "Dell P2723D", got, got + timedelta(days=1095)])
write("assets.csv", ["asset_tag","emp_id","kind","model","assigned_on","warranty_until"], assets)

scrub = lambda s: re.sub(r"\s+", " ", re.sub(r"https?://\S+", "[link]", re.sub(r"[\w.+-]+@[\w.-]+", "[email]", s))).strip()
source = [r for r in csv.DictReader(open(sys.argv[1], encoding="utf-8")) if 20 < len(r["description"]) < 500]
source = [r for r in source if (r["subject"] + r["description"]).isascii()]
rows = []
for r in R.sample(source, 120):
    made = TODAY - timedelta(days=R.randrange(5, 240))
    rows.append([R.choice(people)[0], scrub(r["subject"])[:120], scrub(r["description"]), r["category"], r["priority"], R.choice(["resolved"] * 4 + ["open"]), made])
write("tickets.csv", ["emp_id","subject","description","category","priority","status","created_at"], sorted(rows, key=lambda r: r[6]))
