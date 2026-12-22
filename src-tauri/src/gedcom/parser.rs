//! Line-level GEDCOM parser producing a tree of records. Tolerant of the usual sloppiness:
//! CRLF, leading spaces, missing xrefs, CONC/CONT continuations, and unknown tags.

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Node {
    pub tag: String,
    pub xref: Option<String>,
    pub value: String,
    pub children: Vec<Node>,
}

impl Node {
    pub fn child(&self, tag: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.tag == tag)
    }
    pub fn children_tagged<'a>(&'a self, tag: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |c| c.tag == tag)
    }
    pub fn value_of(&self, tag: &str) -> &str {
        self.child(tag).map(|c| c.value.as_str()).unwrap_or("")
    }
    /// `@I12@` -> `I12`
    pub fn pointer(&self) -> Option<&str> {
        let v = self.value.trim();
        if v.len() >= 3 && v.starts_with('@') && v.ends_with('@') { Some(&v[1..v.len() - 1]) } else { None }
    }
}

struct Line {
    level: usize,
    xref: Option<String>,
    tag: String,
    value: String,
}

fn parse_line(raw: &str) -> Option<Line> {
    let line = raw.trim_end_matches(['\r', '\n']).trim_start();
    if line.is_empty() {
        return None;
    }
    let mut parts = line.splitn(2, ' ');
    let level: usize = parts.next()?.parse().ok()?;
    let rest = parts.next().unwrap_or("").trim_start();
    let (xref, rest) = if rest.starts_with('@') {
        match rest[1..].find('@') {
            Some(end) => (Some(rest[1..1 + end].to_string()), rest[end + 2..].trim_start()),
            None => (None, rest),
        }
    } else {
        (None, rest)
    };
    let mut tv = rest.splitn(2, ' ');
    let tag = tv.next().unwrap_or("").trim().to_ascii_uppercase();
    if tag.is_empty() {
        return None;
    }
    let value = tv.next().unwrap_or("").to_string();
    Some(Line { level, xref, tag, value })
}

/// Parse whole-file text into top-level records (HEAD, INDI, FAM, NOTE, OBJE, ...).
pub fn parse(text: &str) -> Vec<Node> {
    let mut roots: Vec<Node> = Vec::new();
    // Stack of (level, path of child indexes) is awkward in Rust; build with a stack of Nodes.
    let mut stack: Vec<(usize, Node)> = Vec::new();

    fn close_to(level: usize, stack: &mut Vec<(usize, Node)>, roots: &mut Vec<Node>) {
        while let Some((l, _)) = stack.last() {
            if *l < level {
                break;
            }
            let (_, node) = stack.pop().unwrap();
            match stack.last_mut() {
                Some((_, parent)) => parent.children.push(node),
                None => roots.push(node),
            }
        }
    }

    for raw in text.lines() {
        let Some(line) = parse_line(raw) else { continue };
        match line.tag.as_str() {
            "CONC" | "CONT" => {
                if let Some((_, node)) = stack.last_mut() {
                    if line.tag == "CONT" {
                        node.value.push('\n');
                    }
                    node.value.push_str(&line.value);
                }
                continue;
            }
            _ => {}
        }
        close_to(line.level, &mut stack, &mut roots);
        stack.push((line.level, Node { tag: line.tag, xref: line.xref, value: line.value, children: vec![] }));
    }
    close_to(0, &mut stack, &mut roots);
    roots
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_levels_xrefs_and_continuations() {
        let text = "0 HEAD\r\n1 CHAR UTF-8\r\n0 @I1@ INDI\r\n1 NAME John /Smith/\r\n2 GIVN John\r\n1 NOTE First line\r\n2 CONT second line\r\n2 CONC , continued\r\n0 TRLR\r\n";
        let roots = parse(text);
        assert_eq!(roots.len(), 3);
        let indi = &roots[1];
        assert_eq!(indi.tag, "INDI");
        assert_eq!(indi.xref.as_deref(), Some("I1"));
        assert_eq!(indi.value_of("NAME"), "John /Smith/");
        assert_eq!(indi.child("NAME").unwrap().value_of("GIVN"), "John");
        assert_eq!(indi.value_of("NOTE"), "First line\nsecond line, continued");
    }

    #[test]
    fn pointer_values() {
        let roots = parse("0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I3@\n1 CHIL @I4@\n");
        let fam = &roots[0];
        assert_eq!(fam.child("HUSB").unwrap().pointer(), Some("I1"));
        assert_eq!(fam.children_tagged("CHIL").count(), 2);
    }

    #[test]
    fn tolerates_garbage_lines() {
        let roots = parse("junk\n0 HEAD\n\n   1 SOUR FTM\nnot a line\n0 TRLR\n");
        assert_eq!(roots.len(), 2);
        assert_eq!(roots[0].value_of("SOUR"), "FTM");
    }
}
