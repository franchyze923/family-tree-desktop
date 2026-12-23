//! Fuzzy genealogy dates.
//!
//! Users type whatever they know: "1890", "Mar 1890", "about 1890", "before 12 Mar 1890",
//! "between 1890 and 1895". We keep the text exactly as typed, derive a numeric sort key
//! (YYYYMMDD with zeros for unknown parts) and a tidy display form.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DateQualifier {
    Exact,
    About,
    Before,
    After,
    Between,
    Estimated,
    /// Text we could not interpret. Still stored and shown as typed.
    Unknown,
}

impl DateQualifier {
    pub fn as_str(self) -> &'static str {
        match self {
            DateQualifier::Exact => "exact",
            DateQualifier::About => "about",
            DateQualifier::Before => "before",
            DateQualifier::After => "after",
            DateQualifier::Between => "between",
            DateQualifier::Estimated => "estimated",
            DateQualifier::Unknown => "unknown",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "exact" => DateQualifier::Exact,
            "about" => DateQualifier::About,
            "before" => DateQualifier::Before,
            "after" => DateQualifier::After,
            "between" => DateQualifier::Between,
            "estimated" => DateQualifier::Estimated,
            _ => DateQualifier::Unknown,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedDate {
    /// As typed, trimmed.
    pub text: String,
    pub qualifier: DateQualifier,
    /// YYYYMMDD, unknown month/day as 00. None when nothing parsed.
    pub sort: Option<i64>,
    /// End of a "between" range.
    pub sort_end: Option<i64>,
    /// Normalized, e.g. "about 12 Mar 1890". Falls back to `text`.
    pub display: String,
}

impl ParsedDate {
    pub fn empty() -> Self {
        ParsedDate { text: String::new(), qualifier: DateQualifier::Unknown, sort: None, sort_end: None, display: String::new() }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct PartialDate {
    year: i32,
    month: u32, // 0 = unknown
    day: u32,   // 0 = unknown
}

impl PartialDate {
    fn sort_key(self) -> i64 {
        self.year as i64 * 10_000 + self.month as i64 * 100 + self.day as i64
    }

    fn display(self) -> String {
        match (self.month, self.day) {
            (0, _) => format!("{}", self.year),
            (m, 0) => format!("{} {}", MONTHS[(m - 1) as usize], self.year),
            (m, d) => format!("{} {} {}", d, MONTHS[(m - 1) as usize], self.year),
        }
    }
}

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

fn month_from_name(s: &str) -> Option<u32> {
    let s = s.trim_end_matches('.').to_ascii_lowercase();
    if s.len() < 3 {
        return None;
    }
    let full = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    full.iter().position(|m| m.starts_with(&s) && s.len() <= m.len()).map(|i| i as u32 + 1)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
            if leap { 29 } else { 28 }
        }
        _ => 0,
    }
}

fn valid(year: i32, month: u32, day: u32) -> Option<PartialDate> {
    if !(1..=9999).contains(&year) {
        return None;
    }
    if month > 12 {
        return None;
    }
    if day > 0 && (month == 0 || day > days_in_month(year, month)) {
        return None;
    }
    Some(PartialDate { year, month, day })
}

fn is_year(tok: &str) -> Option<i32> {
    if tok.len() == 4 && tok.chars().all(|c| c.is_ascii_digit()) {
        tok.parse().ok()
    } else {
        None
    }
}

fn small_num(tok: &str) -> Option<u32> {
    if !tok.is_empty() && tok.len() <= 2 && tok.chars().all(|c| c.is_ascii_digit()) {
        tok.parse().ok()
    } else {
        None
    }
}

/// Parse one date without qualifier words.
fn parse_partial(s: &str) -> Option<PartialDate> {
    let s = s.trim().trim_end_matches(',');
    if s.is_empty() {
        return None;
    }

    // ISO: 1890-03-12 or 1890-03
    if s.len() >= 7 && s.as_bytes()[4] == b'-' {
        let parts: Vec<&str> = s.split('-').collect();
        let year = is_year(parts[0])?;
        let month = parts.get(1).and_then(|m| small_num(m))?;
        let day = parts.get(2).map(|d| small_num(d)).unwrap_or(Some(0))?;
        return valid(year, month, day);
    }

    // US slashes: 3/12/1890 or 3/1890
    if s.contains('/') {
        let parts: Vec<&str> = s.split('/').collect();
        return match parts.as_slice() {
            [m, d, y] => valid(is_year(y)?, small_num(m)?, small_num(d)?),
            [m, y] => valid(is_year(y)?, small_num(m)?, 0),
            _ => None,
        };
    }

    let toks: Vec<&str> = s.split_whitespace().map(|t| t.trim_end_matches(',')).collect();
    match toks.as_slice() {
        [y] => valid(is_year(y)?, 0, 0),
        [a, y] => {
            let year = is_year(y)?;
            valid(year, month_from_name(a)?, 0)
        }
        [a, b, y] => {
            let year = is_year(y)?;
            // "12 Mar 1890" or "Mar 12 1890"
            if let (Some(d), Some(m)) = (small_num(a), month_from_name(b)) {
                valid(year, m, d)
            } else if let (Some(m), Some(d)) = (month_from_name(a), small_num(b)) {
                valid(year, m, d)
            } else {
                None
            }
        }
        _ => None,
    }
}

pub fn parse_date(input: &str) -> ParsedDate {
    let text = input.trim().to_string();
    if text.is_empty() {
        return ParsedDate::empty();
    }
    let lower = text.to_ascii_lowercase();
    let unknown = || ParsedDate { text: text.clone(), qualifier: DateQualifier::Unknown, sort: None, sort_end: None, display: text.clone() };

    // between X and Y
    for prefix in ["between ", "bet ", "bet. "] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            let mut parts = rest.splitn(2, " and ");
            let a = parts.next().unwrap_or("");
            let b = parts.next().unwrap_or("");
            return match (parse_partial(a), parse_partial(b)) {
                (Some(a), Some(b)) => ParsedDate {
                    text,
                    qualifier: DateQualifier::Between,
                    sort: Some(a.sort_key()),
                    sort_end: Some(b.sort_key()),
                    display: format!("between {} and {}", a.display(), b.display()),
                },
                _ => unknown(),
            };
        }
    }

    let qualifiers: [(&[&str], DateQualifier); 4] = [
        (&["about ", "abt ", "abt. ", "circa ", "ca ", "ca. ", "c. ", "c ", "~"], DateQualifier::About),
        (&["before ", "bef ", "bef. ", "by "], DateQualifier::Before),
        (&["after ", "aft ", "aft. ", "since "], DateQualifier::After),
        (&["estimated ", "est ", "est. ", "calculated ", "calc ", "cal "], DateQualifier::Estimated),
    ];
    for (prefixes, qualifier) in qualifiers {
        for p in prefixes {
            if let Some(rest) = lower.strip_prefix(p) {
                return match parse_partial(rest) {
                    Some(d) => ParsedDate {
                        text,
                        qualifier,
                        sort: Some(d.sort_key()),
                        sort_end: None,
                        display: format!("{} {}", qualifier.as_str(), d.display()),
                    },
                    None => unknown(),
                };
            }
        }
    }

    match parse_partial(&lower) {
        Some(d) => ParsedDate { text, qualifier: DateQualifier::Exact, sort: Some(d.sort_key()), sort_end: None, display: d.display() },
        None => unknown(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &str) -> ParsedDate {
        parse_date(s)
    }

    #[test]
    fn year_only() {
        let d = p("1890");
        assert_eq!(d.qualifier, DateQualifier::Exact);
        assert_eq!(d.sort, Some(18900000));
        assert_eq!(d.display, "1890");
    }

    #[test]
    fn month_year() {
        assert_eq!(p("Mar 1890").sort, Some(18900300));
        assert_eq!(p("March 1890").display, "Mar 1890");
        assert_eq!(p("1890-03").sort, Some(18900300));
    }

    #[test]
    fn full_dates_in_common_forms() {
        for s in ["12 Mar 1890", "12 March 1890", "Mar 12, 1890", "March 12 1890", "1890-03-12", "3/12/1890"] {
            let d = p(s);
            assert_eq!(d.sort, Some(18900312), "{s}");
            assert_eq!(d.display, "12 Mar 1890", "{s}");
        }
    }

    #[test]
    fn qualifiers() {
        assert_eq!(p("abt 1890").qualifier, DateQualifier::About);
        assert_eq!(p("About 1890").display, "about 1890");
        assert_eq!(p("c. 1890").qualifier, DateQualifier::About);
        assert_eq!(p("bef 12 Mar 1890").qualifier, DateQualifier::Before);
        assert_eq!(p("after 1900").sort, Some(19000000));
        assert_eq!(p("est 1850").qualifier, DateQualifier::Estimated);
    }

    #[test]
    fn between() {
        let d = p("between 1890 and Mar 1895");
        assert_eq!(d.qualifier, DateQualifier::Between);
        assert_eq!(d.sort, Some(18900000));
        assert_eq!(d.sort_end, Some(18950300));
        assert_eq!(d.display, "between 1890 and Mar 1895");
    }

    #[test]
    fn keeps_text_as_typed() {
        assert_eq!(p("  Abt 1890 ").text, "Abt 1890");
    }

    #[test]
    fn garbage_is_kept_but_unsorted() {
        let d = p("sometime in the spring");
        assert_eq!(d.qualifier, DateQualifier::Unknown);
        assert_eq!(d.sort, None);
        assert_eq!(d.display, "sometime in the spring");
    }

    #[test]
    fn invalid_days_rejected() {
        assert_eq!(p("30 Feb 1890").qualifier, DateQualifier::Unknown);
        assert_eq!(p("29 Feb 1896").sort, Some(18960229));
    }

    #[test]
    fn empty() {
        assert_eq!(p("   "), ParsedDate::empty());
    }

    #[test]
    fn sort_order_is_chronological() {
        let mut keys = vec![p("1895").sort, p("12 Mar 1890").sort, p("Mar 1890").sort, p("1890").sort];
        keys.sort();
        assert_eq!(keys, vec![Some(18900000), Some(18900300), Some(18900312), Some(18950000)]);
    }
}
