"""Rebuild the optional offline worksheet with Python 3 and XlsxWriter 3.2.9.

Example: python3 build_sheet.py /path/to/a/new/renewal.xlsx
This script is independent of the Node CLI. It reads no account data.
"""
import argparse
from datetime import datetime
from pathlib import Path

import xlsxwriter

# Row, label, unit, synthetic example, hint. Dollars are entered directly.
FIELDS = [
    (9, "Active profiles", "count", 10300, "Use one fresh reading for the full billing family."),
    (10, "Current profile limit", "count", 11000, "Include any child accounts billed on this plan."),
    (11, "Quoted profile limit", "count", 10000, "Use the written offer for the lower tier."),
    (12, "Growth through renewal", "count", 0, "Allow for new profiles. Use zero only if justified."),
    (13, "Eligible after exclusions", "count", 300, "Count reviewed profiles only. Never act on a count alone."),
    (15, "Emails already sent", "count", 0, "Count only sends in the proposed cycle. Future cycle? Enter 0."),
    (16, "Full cycle forecast", "count", 95000, "Include sends already made, campaigns and automated flows."),
    (17, "Quoted send limit", "count", 100000, "Check the actual allowance on the quote."),
    (19, "Hours since reading", "count", 4, "Round up. Refresh readings older than 24 hours."),
    (20, "Hours until cutoff", "count", 144, "Round down to the earlier of renewal and the change deadline."),
    (21, "Terms and timing checked?", "flag", "Yes", "Verify limits, group, dates, alternatives and change process."),
    (22, "Exclusions checked?", "flag", "Yes", "Confirm consent, full history, buyers, VIPs and protected groups."),
    (23, "Same result free?", "flag", "Yes", "Can your team reach the quoted bill without paying for help?"),
    (25, "Current bill", "usd", 230, "Use only if you can keep this price for the next cycle."),
    (26, "Lower quote", "usd", 180, "Include required extras. Hold if volume charges are unclear."),
    (27, "Proposed fee", "usd", 19, "For outside help this cycle. This worksheet is free."),
    (28, "Best bill without help", "usd", 180, "Include staying put. Never exceed the current bill."),
    (29, "Extra cost and risk", "usd", 0, "Added staff cost and lost contribution vs. that option. USD."),
    (33, "New bill", "usd", 180, "Enter after renewal. Leave blank until the bill arrives."),
    (34, "Fee actually paid", "usd", 19, "Enter zero if you handled it yourself."),
    (35, "Bills comparable?", "flag", "Yes", "Check dates, rates, services, discounts, credits and taxes."),
]

SECTIONS = {
    8: "01     ACCOUNT LEAD     /     Check who counts",
    14: "02     CAMPAIGN LEAD     /     Use one billing cycle for all three figures",
    18: "03     ACCOUNT OWNER     /     Leave unknowns blank",
    24: "04     FINANCE     /     Compare the quote with what you would do anyway",
    32: "05     NEXT INVOICE     /     Keep the original plan above for comparison",
}


def valid(*rows):
    """Check inputs even if a paste has bypassed spreadsheet validation."""
    checks = []
    units = {i: kind for i, _, kind, _, _ in FIELDS}
    for i in rows:
        cell = f"B{i}"
        checks.append(f"NOT(_xlfn.ISFORMULA({cell}))")
        if units[i] == "flag":
            checks.append(f'OR({cell}="Yes",{cell}="No")')
        else:
            places = 2 if units[i] == "usd" else 0
            checks.extend((f"ISNUMBER({cell})", f"NOT(ISLOGICAL({cell}))", f"{cell}>=0", f"{cell}<=999999999",
                           f"{cell}=ROUND({cell},{places})"))
    return "AND(" + ",".join(checks) + ")"


def decide(column):
    # Check feasibility separately from the price of getting help.
    rules = [
        (f"NOT({valid(9,10,11,12,13)})", "Hold", "Complete the profile counts with whole numbers."),
        ("OR(B11<=0,B11>=B10,B9>B10,B13>B9)", "Hold", "Recheck the profile limits and eligible count."),
        (f"OR(NOT({valid(15,16,17)}),B17<=0)", "Hold", "Check the forecast and send limit."),
        ("B5<0", "Hold", "The lower tier falls short on sends. Recheck the campaign."),
        ("B16<B15", "Hold", "Include every email already sent in the forecast."),
        (f"NOT({valid(19,20)})", "Hold", "Confirm the meter age and change deadline."),
        ("B19>24", "Hold", "Refresh the reading with the billing owner."),
        ("B20<=72", "Hold", "Too close to the cutoff for this review. Revisit next cycle."),
        (f'OR(NOT({valid(21)}),B21<>"Yes")', "Hold", "Confirm the terms and effective date."),
        (f'OR(NOT({valid(22)}),B22<>"Yes")', "Hold", "Finish the history, consent and exclusions check."),
        ("B6>300", "Hold", "The gap exceeds this worksheet’s 300-profile review limit."),
        ("B7<0", "Hold", "Too few eligible profiles after allowing for growth."),
        (f"NOT({valid(23,25,26,27,28,29)})", "Hold", "Complete the free option check, prices and extra costs."),
        ("B28>B25", "Hold", "Your alternative exceeds the price of staying put."),
        ('AND(B23="Yes",B28<>B26)', "Hold", "Recheck the direct price against the free route."),
        ('B23="Yes"', "No sale", "Use the free route. Verify the next bill."),
        ("B6=0", "No sale", "The profiles already fit. Check the provider’s own options."),
        ("ROUND(B25-B26-B27-B29,2)<=0", "No sale", "Costs consume the difference from the current bill."),
        ("ROUND(B28-B26-B27-B29,2)<=0", "No sale", "Your existing option costs the same or less."),
    ]
    outcome = ("Review", "Ask the billing owner to check the trade-off and the timing.")
    formula = f'"{outcome[column]}"'
    for condition, *answer in reversed(rules):
        formula = f'IF({condition},"{answer[column]}",{formula})'
    fallback = ("Hold", "Check all inputs and formulas.")[column]
    return f'=IFERROR({formula},"{fallback}")'


def results():
    def when(check, expr):
        return f'=IFERROR(IF({check},{expr},""),"")'

    bill = f'AND({valid(25,33,34,35)},B35="Yes")'
    baseline = f'AND({bill},B21="Yes",{valid(21,23,26,28)},B28<=B25,OR(B23="No",AND(B28=B26,B28=B33)))'
    return [
        (5, "Sends left", "count", when(f"AND({valid(15,16,17)},B17>0)", "B17-MAX(B15,B16)"),
         5000, "Negative means the quoted volume falls short."),
        (6, "Profiles over limit", "count", when(f"AND({valid(9,11,12)},B11>0)", "MAX(0,B9+B12-B11)"),
         300, "Includes growth. This review covers gaps up to 300."),
        (7, "Eligible profiles to spare", "count", when(f"AND(ISNUMBER(B6),{valid(13)},B13<=B9)", "B13-B6"),
         0, "Zero leaves no room for a single additional exclusion."),
        (30, "Quote vs. doing it yourself", "usd", when('AND(B4<>"Hold",B6>0)', "ROUND(B28-B26-B27,2)"),
         -19, "Best bill without help less the quote and fee."),
        (31, "After extra cost and risk", "usd", when("ISNUMBER(B30)", "ROUND(B30-B29,2)"),
         -19, "Positive favors the proposal. Negative favors your alternative."),
        (36, "Bill decrease", "usd", when(bill, "ROUND(B25-B33,2)"),
         50, "Current bill less new bill. Negative means the bill rose."),
        (37, "Decrease after fee", "usd", when(bill, "ROUND(B25-B33-B34,2)"),
         31, "Compared with your old bill, after the actual fee."),
        (38, "Change vs. doing it yourself", "usd", when(baseline, "ROUND(B28-B33-B34,2)"),
         -19, "Verify the alternative. Compare bills and fee before staff costs."),
    ]


def build(stream):
    with xlsxwriter.Workbook(stream, {"in_memory": True}) as book:
        book.set_properties({"title": "Email renewal review", "author": "Quicksilver Lab",
                             "created": datetime(2026, 12, 12)})
        ink, dark, green = "#102F3D", "#123947", "#00634F"
        mint, blue, warm = "#E5F4ED", "#E6F1FF", "#FFEBCD"
        number = {"usd": '"$"#,##0.00;[Red]("$"#,##0.00);"$"0.00',
                  "count": '#,##0;[Red](#,##0);0', "flag": "General"}

        def style(bg="white", fg=ink, size=11, bold=False, align="left", **kw):
            return book.add_format(dict(font_name="Calibri", font_size=size, font_color=fg,
                bold=bold, bg_color=bg, valign="vcenter", align=align, indent=1, **kw))

        top = style(ink, "#9AE2C9", 10, True)
        title = style(ink, "white", 20, True)
        subtitle = style("#EFF4F6", ink, 11)
        band = style(dark, "white", 11, True)
        label, hint = style(size=11, bold=True), style(fg="#3D5261", size=10.5)
        entry = {key: style(blue, "#124E92", 12, True, "right", num_format=fmt,
                            bottom=1, bottom_color="white", locked=False)
                 for key, fmt in number.items()}
        answer = {key: style(mint, green, 12, True, "right", num_format=fmt)
                  for key, fmt in number.items()}
        keyline = style(mint, ink, 11, True)
        detail = style(mint, ink, 10.5)
        notice = style(warm, ink, 11, True)
        verdict = style(warm, ink, 13, True, "right")
        reason = style(warm, ink, 10.5, True)

        for sample in (False, True):
            sheet = book.add_worksheet("Worked example" if sample else "Renewal")
            sheet.set_tab_color("#BD682A" if sample else green)
            sheet.set_paper(1)
            sheet.set_portrait()
            sheet.fit_to_pages(1, 1)
            sheet.center_horizontally()
            sheet.set_margins(left=0.28, right=0.28, top=0.32, bottom=0.32)
            sheet.print_area("A1:C40")
            sheet.hide_gridlines(2)
            sheet.set_zoom(90)
            sheet.freeze_panes(4, 0)
            sheet.set_column("A:A", 32)
            sheet.set_column("B:B", 22)
            sheet.set_column("C:C", 69)
            sheet.set_default_row(20)
            sheet.set_row(0, 20)
            sheet.set_row(1, 32)
            sheet.set_row(2, 24)
            sheet.set_row(3, 28)
            sheet.set_row(39, 23)
            sheet.protect("", {"select_locked_cells": True, "select_unlocked_cells": True})
            tag = "FICTIONAL EXAMPLE     /     NO CUSTOMER DATA" if sample else "PRIVATE WORKING COPY     /     ONE BILLING FAMILY"
            sheet.merge_range("A1:C1", "PROFILETRIM     /     " + tag + "     /     MONTHLY USD", top)
            sheet.merge_range("A2:C2", "Will the lower tier cover the next campaign?", title)
            guidance = ("Try 104,000 in B16. Check the hold, then restore 95,000. The invoice below is also fictional."
                        if sample else "Enter values only in blue. Keep names and records out. Try the Worked example tab first.")
            sheet.merge_range("A3:C3", guidance, subtitle)
            sheet.write("A4", "Planning decision", notice)
            sheet.write_formula("B4", decide(0), verdict, "No sale" if sample else "Hold")
            sheet.write_formula("C4", decide(1), reason, "Use the free route. Verify the next bill."
                                if sample else "Complete the profile counts with whole numbers.")
            for row, text in SECTIONS.items():
                sheet.set_row(row - 1, 23)
                sheet.merge_range(f"A{row}:C{row}", text, band)
            for row, text, kind, value, note in FIELDS:
                sheet.write(f"A{row}", text, label)
                cell = f"B{row}"
                sheet.write(cell, value if sample else None, entry[kind])
                sheet.write(f"C{row}", note, hint)
                if kind == "flag":
                    rule = {"validate": "list", "source": ["Yes", "No"]}
                else:
                    places = 2 if kind == "usd" else 0
                    rule = {"validate": "custom", "value":
                            f"=AND(ISNUMBER({cell}),{cell}>=0,{cell}<=999999999,{cell}=ROUND({cell},{places}))"}
                sheet.data_validation(cell, dict(rule, error_title="Check this input",
                    error_message="Choose Yes or No." if kind == "flag" else
                    "Enter 0 to 999999999. Use whole counts or at most two decimal places for USD."))
            for row, text, kind, formula, cached, note in results():
                sheet.write(f"A{row}", text, keyline)
                sheet.write_formula(f"B{row}", formula, answer[kind], cached if sample else "")
                sheet.write(f"C{row}", note, detail)
            sheet.merge_range("A39:C39", "Parentheses mean negative. A blank comparison needs more evidence. Confirm any decision with the billing owner.", subtitle)
            sheet.merge_range("A40:C40", "QUICKSILVER LAB     /     Offline worksheet 1.0     /     No account changes     /     Print only the active sheet", top)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    destination = parser.parse_args().output
    if destination.suffix.lower() != ".xlsx":
        parser.error("Choose a new .xlsx file.")
    with destination.open("xb") as file:
        build(file)
