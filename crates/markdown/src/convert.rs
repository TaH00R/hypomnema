use std::collections::{BTreeMap, BTreeSet};

use hypomnema_schema::{Block, is_image_file, is_valid_link};
use pulldown_cmark::{
    Alignment, BlockQuoteKind, CodeBlockKind, Event, LinkType, Options, Parser, Tag, TagEnd,
};
use serde_json::{Map, Value, json};

/// What a note can refer to.
pub struct Surroundings<'a> {
    /// The lessons made from notes: page IDs by the notes' paths.
    pub lessons: &'a BTreeMap<String, String>,
    /// All files beside the notes.
    pub paths: &'a BTreeSet<String>,
    /// Where those files can be read on the web, ending in `/`.
    pub base_url: Option<&'a str>,
}

#[derive(Debug, Default)]
pub struct Converted {
    /// From the note's front matter or first heading.
    pub title: Option<String>,
    pub blocks: Vec<Block>,
    /// Paths of the picture files that the blocks show, which name them the same way.
    pub pictures: BTreeSet<String>,
    /// What could not be converted exactly, in readable English, without repetition.
    pub problems: BTreeSet<String>,
}

pub fn convert(path: &str, text: &str, around: &Surroundings) -> Converted {
    let options = Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_MATH
        | Options::ENABLE_GFM
        | Options::ENABLE_WIKILINKS;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (details, text) = split_front_matter(text);
    let mut converter = Converter {
        events: Parser::new_ext(text, options).collect(),
        next: 0,
        path,
        around,
        marks: Vec::new(),
        result: Converted::default(),
    };
    converter.front_matter(details);
    let mut parts = converter.parts();
    let mut result = converter.result;

    let heading = |part: &Part| match part {
        Part::Heading(1, runs) => Some(plain(runs)).filter(|text| !text.trim().is_empty()),
        _ => None,
    };
    let first = parts.first().and_then(heading);
    // Shown above the page already.
    if first.is_some() && (result.title.is_none() || result.title == first) {
        parts.remove(0);
        result.title = first;
    }
    // Level 1 is only for titles, so if there are more of them everything moves down.
    let shift = u8::from(parts.iter().any(|part| matches!(part, Part::Heading(1, _))));
    let blocks = parts.into_iter().map(|part| part.into_block(shift));
    result.blocks = blocks
        .enumerate()
        .map(|(index, (kind, data))| Block {
            id: format!("b{}", index + 1),
            kind: kind.into(),
            version: 1,
            data,
            extra: Map::new(),
        })
        .collect();
    result
}

#[derive(Debug, Clone, PartialEq)]
struct Run {
    text: String,
    marks: Vec<Mark>,
}

/// In the order in which they are stored.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Mark {
    Bold,
    Code,
    Italic,
    Link(String),
    Math,
    Strike,
}

/// Something at the top level of a page.
enum Part {
    Text(Vec<Run>),
    Heading(u8, Vec<Run>),
    List(Vec<Item>, Option<u64>),
    Other(&'static str, Value),
}

struct Item {
    text: Vec<Run>,
    checked: Option<bool>,
    list: Option<(Vec<Item>, Option<u64>)>,
}

impl Part {
    fn into_block(self, shift: u8) -> (&'static str, Value) {
        match self {
            Part::Text(runs) => ("paragraph", json!({ "text": to_json(&runs) })),
            Part::Heading(level, runs) => {
                let level = (level + shift).clamp(2, 6);
                ("heading", json!({ "level": level, "text": to_json(&runs) }))
            }
            Part::List(items, start) => ("list", list_json(items, start)),
            Part::Other(kind, data) => (kind, data),
        }
    }
}

fn list_json(items: Vec<Item>, start: Option<u64>) -> Value {
    let is_check = items.iter().all(|item| item.checked.is_some());
    let items: Vec<Value> = items
        .into_iter()
        .map(|mut item| {
            if let (Some(checked), false) = (item.checked, is_check) {
                let sign = if checked { "☑ " } else { "☐ " };
                push(&mut item.text, sign, &[], true);
            }
            let mut json = json!({ "text": to_json(&item.text) });
            if is_check {
                json["checked"] = item.checked.into();
            }
            if let Some((items, start)) = item.list {
                json["list"] = list_json(items, start);
            }
            json
        })
        .collect();
    match start {
        _ if is_check => json!({ "style": "check", "items": items }),
        None => json!({ "style": "bullet", "items": items }),
        Some(1) => json!({ "style": "number", "items": items }),
        Some(start) => json!({ "style": "number", "start": start, "items": items }),
    }
}

fn to_json(runs: &[Run]) -> Value {
    let runs = runs.iter().map(|Run { text, marks }| {
        let marks: Vec<Value> = marks
            .iter()
            .map(|mark| match mark {
                Mark::Bold => json!({ "type": "bold" }),
                Mark::Code => json!({ "type": "code" }),
                Mark::Italic => json!({ "type": "italic" }),
                Mark::Link(href) => json!({ "type": "link", "href": href }),
                Mark::Math => json!({ "type": "math" }),
                Mark::Strike => json!({ "type": "strike" }),
            })
            .collect();
        match marks.is_empty() {
            true => json!({ "text": text }),
            false => json!({ "text": text, "marks": marks }),
        }
    });
    runs.collect()
}

fn plain(runs: &[Run]) -> String {
    let text: String = runs.iter().map(|run| run.text.as_str()).collect();
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Adds text to `runs`, joining it with a neighbor in the same style. Formulas stay apart.
fn push(runs: &mut Vec<Run>, text: &str, marks: &[Mark], at_start: bool) {
    if text.is_empty() {
        return;
    }
    let mut marks = marks.to_vec();
    marks.sort();
    marks.dedup();
    let neighbor = match at_start {
        true => runs.first_mut(),
        false => runs.last_mut(),
    };
    match neighbor {
        Some(run) if run.marks == marks && !marks.contains(&Mark::Math) => match at_start {
            true => run.text.insert_str(0, text),
            false => run.text.push_str(text),
        },
        _ => {
            let index = if at_start { 0 } else { runs.len() };
            let text = text.to_owned();
            runs.insert(index, Run { text, marks });
        }
    }
}

fn append(runs: &mut Vec<Run>, more: Vec<Run>) {
    for run in more {
        push(runs, &run.text, &run.marks, false);
    }
}

/// Without space at both ends, which Markdown leaves around pictures.
fn trimmed(mut runs: Vec<Run>) -> Vec<Run> {
    while let Some(run) = runs.first_mut() {
        run.text = run.text.trim_start().to_owned();
        if !run.text.is_empty() {
            break;
        }
        runs.remove(0);
    }
    while let Some(run) = runs.last_mut() {
        run.text = run.text.trim_end().to_owned();
        if !run.text.is_empty() {
            break;
        }
        runs.pop();
    }
    runs
}

struct Converter<'a> {
    events: Vec<Event<'a>>,
    next: usize,
    path: &'a str,
    around: &'a Surroundings<'a>,
    /// Styles around the current text.
    marks: Vec<Mark>,
    result: Converted,
}

impl<'a> Converter<'a> {
    fn peek(&self) -> Option<&Event<'a>> {
        self.events.get(self.next)
    }

    fn take(&mut self) -> Option<Event<'a>> {
        let event = self.events.get(self.next).cloned();
        self.next += 1;
        event
    }

    fn problem(&mut self, text: impl Into<String>) {
        self.result.problems.insert(text.into());
    }

    /// Everything up to the end of the surrounding block, which it leaves in place.
    fn parts(&mut self) -> Vec<Part> {
        let mut parts = Vec::new();
        while let Some(event) = self.peek() {
            match event {
                Event::End(_) => break,
                Event::Rule => {
                    self.next += 1;
                    parts.push(Part::Other("divider", json!({})));
                }
                Event::Start(tag) if !is_inline(tag) => {
                    let tag = tag.clone();
                    self.next += 1;
                    self.block(tag, &mut parts);
                    // Its end.
                    self.next += 1;
                }
                _ => parts.extend(self.text()),
            }
        }
        parts
    }

    fn block(&mut self, tag: Tag<'a>, parts: &mut Vec<Part>) {
        match tag {
            Tag::Paragraph => parts.extend(self.text()),
            Tag::Heading { level, .. } => {
                let mut runs = Vec::new();
                let mut others = Vec::new();
                for part in self.text() {
                    match part {
                        Part::Text(more) => append(&mut runs, more),
                        other => others.push(other),
                    }
                }
                if !runs.is_empty() {
                    parts.push(Part::Heading(level as u8, runs));
                }
                parts.append(&mut others);
            }
            Tag::BlockQuote(kind) => self.quote(kind, parts),
            Tag::CodeBlock(kind) => {
                let code = self.raw_text();
                let code = code.strip_suffix('\n').unwrap_or(&code);
                let info = match &kind {
                    CodeBlockKind::Fenced(info) => info.trim(),
                    CodeBlockKind::Indented => "",
                };
                let end = info.find([' ', ',', '{']).unwrap_or(info.len());
                let (language, details) = info.split_at(end);
                if !details.is_empty() {
                    self.problem(format!("Details of a code block were left out: {info}"));
                }
                parts.push(match language {
                    "math" => equation(code),
                    "" => Part::Other("code", json!({ "code": code })),
                    _ => Part::Other("code", json!({ "code": code, "language": language })),
                });
            }
            Tag::HtmlBlock => {
                let html = self.raw_text();
                self.html(&html, parts);
            }
            Tag::List(start) => self.list(start, parts),
            Tag::Table(align) => self.table(&align, parts),
            Tag::FootnoteDefinition(label) => {
                let mut inner = self.parts();
                let label = format!("[{label}] ");
                match inner.first_mut() {
                    Some(Part::Text(runs)) => push(runs, &label, &[], true),
                    _ => inner.insert(0, Part::Text(vec![text_run(label.trim_end())])),
                }
                parts.append(&mut inner);
            }
            // Only from extensions that are off. Their contents are kept.
            _ => parts.append(&mut self.parts()),
        }
    }

    /// Collects text up to the end of this block without looking at styles.
    fn raw_text(&mut self) -> String {
        let mut all = String::new();
        while let Some(event) = self.peek() {
            match event {
                Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                    all.push_str(text);
                }
                Event::End(_) => break,
                _ => {}
            }
            self.next += 1;
        }
        all
    }

    fn front_matter(&mut self, text: &str) {
        let mut left_out = Vec::new();
        for line in text.lines() {
            // Deeper lines and lists belong to a field that is named already.
            let Some((name, value)) = line.split_once(':') else {
                continue;
            };
            if name.starts_with([' ', '\t', '-', '#']) {
                continue;
            }
            let value = value.trim().trim_matches(['"', '\'']);
            if name == "title" && !value.is_empty() {
                self.result.title = Some(value.to_owned());
            } else {
                left_out.push(name.trim().to_owned());
            }
        }
        if !left_out.is_empty() {
            let names = left_out.join(", ");
            self.problem(format!("Details at the top were left out: {names}"));
        }
    }

    fn quote(&mut self, kind: Option<BlockQuoteKind>, parts: &mut Vec<Part>) {
        let mut runs = Vec::new();
        let mut others = Vec::new();
        for part in self.parts() {
            match part {
                Part::Text(more) if others.is_empty() => {
                    if !runs.is_empty() {
                        push(&mut runs, "\n", &[], false);
                    }
                    append(&mut runs, more);
                }
                other => others.push(other),
            }
        }
        if !others.is_empty() {
            self.problem("Lists, code or pictures inside a quote now stand below it");
        }
        let text = to_json(&runs);
        let (kind, title) = match kind {
            None => {
                if !runs.is_empty() {
                    parts.push(Part::Other("quote", json!({ "text": text })));
                }
                parts.append(&mut others);
                return;
            }
            Some(BlockQuoteKind::Note) => ("note", None),
            Some(BlockQuoteKind::Tip) => ("tip", None),
            Some(BlockQuoteKind::Important) => ("note", Some("Important")),
            Some(BlockQuoteKind::Warning) => ("warning", None),
            Some(BlockQuoteKind::Caution) => ("warning", Some("Caution")),
        };
        let mut data = json!({ "kind": kind, "text": text });
        if let Some(title) = title {
            data["title"] = title.into();
        }
        parts.push(Part::Other("callout", data));
        parts.append(&mut others);
    }

    /// Items hold one text and one inner list. Anything else goes below its item, and the
    /// list continues after it.
    fn list(&mut self, start: Option<u64>, parts: &mut Vec<Part>) {
        let mut items: Vec<Item> = Vec::new();
        let mut number = start;
        while let Some(Event::Start(Tag::Item)) = self.peek() {
            self.next += 1;
            let mut item = Item {
                text: Vec::new(),
                checked: self.task(),
                list: None,
            };
            let mut below = Vec::new();
            for part in self.parts() {
                match part {
                    Part::Text(more) if below.is_empty() && item.list.is_none() => {
                        if !item.text.is_empty() {
                            push(&mut item.text, "\n", &[], false);
                        }
                        append(&mut item.text, more);
                    }
                    Part::List(items, start) if below.is_empty() && item.list.is_none() => {
                        item.list = Some((items, start));
                    }
                    other => below.push(other),
                }
            }
            // Its end.
            self.next += 1;
            items.push(item);
            if !below.is_empty() {
                self.problem("Code, pictures or tables inside a list now stand below their item");
                let count = items.len() as u64;
                parts.push(Part::List(std::mem::take(&mut items), number));
                number = number.map(|number| number + count);
                parts.append(&mut below);
            }
        }
        if !items.is_empty() {
            parts.push(Part::List(items, number));
        }
    }

    /// The box at the start of a checklist item.
    fn task(&mut self) -> Option<bool> {
        let at = match self.peek() {
            Some(Event::Start(Tag::Paragraph)) => self.next + 1,
            _ => self.next,
        };
        let Some(Event::TaskListMarker(checked)) = self.events.get(at) else {
            return None;
        };
        let checked = *checked;
        self.events.remove(at);
        Some(checked)
    }

    fn table(&mut self, align: &[Alignment], parts: &mut Vec<Part>) {
        let mut rows: Vec<Vec<Value>> = Vec::new();
        let mut below = Vec::new();
        loop {
            match self.take() {
                Some(Event::Start(Tag::TableHead | Tag::TableRow)) => rows.push(Vec::new()),
                Some(Event::Start(Tag::TableCell)) => {
                    let mut runs = Vec::new();
                    for part in self.text() {
                        match part {
                            Part::Text(more) => append(&mut runs, more),
                            other => below.push(other),
                        }
                    }
                    let row = rows.last_mut().expect("cells are in rows");
                    row.push(to_json(&runs));
                }
                Some(Event::End(TagEnd::Table)) | None => break,
                _ => {}
            }
        }
        // The caller skips the end.
        self.next -= 1;
        let mut align: Vec<Value> = align
            .iter()
            .map(|side| match side {
                Alignment::None => Value::Null,
                Alignment::Left => "left".into(),
                Alignment::Center => "center".into(),
                Alignment::Right => "right".into(),
            })
            .collect();
        while align.last().is_some_and(Value::is_null) {
            align.pop();
        }
        let mut data = json!({ "header": true, "rows": rows });
        if !align.is_empty() {
            data["align"] = align.into();
        }
        parts.push(Part::Other("table", data));
        if !below.is_empty() {
            self.problem("Pictures or formulas inside a table now stand below it");
            parts.append(&mut below);
        }
    }

    /// Text up to the next block. Pictures and formulas on their own line split it, because
    /// they are blocks here.
    fn text(&mut self) -> Vec<Part> {
        let mut parts = Vec::new();
        let mut runs: Vec<Run> = Vec::new();
        let flush = |runs: &mut Vec<Run>, parts: &mut Vec<Part>| {
            let text = trimmed(std::mem::take(runs));
            if !text.is_empty() {
                parts.push(Part::Text(text));
            }
        };
        while let Some(event) = self.peek().cloned() {
            match event {
                Event::Text(text) => push(&mut runs, &text, &self.marks, false),
                Event::Code(code) => self.push_with(&mut runs, &code, Mark::Code),
                Event::InlineMath(latex) => self.push_with(&mut runs, latex.trim(), Mark::Math),
                Event::DisplayMath(latex) => {
                    flush(&mut runs, &mut parts);
                    parts.push(equation(latex.trim()));
                }
                Event::SoftBreak => push(&mut runs, " ", &self.marks, false),
                Event::HardBreak => push(&mut runs, "\n", &self.marks, false),
                Event::FootnoteReference(label) => {
                    push(&mut runs, &format!("[{label}]"), &self.marks, false);
                }
                // Not at the start of an item's text, where `task` takes it, but in a heading.
                Event::TaskListMarker(checked) => {
                    let sign = if checked { "☑ " } else { "☐ " };
                    push(&mut runs, sign, &self.marks, false);
                }
                Event::InlineHtml(tag) => {
                    if let Some(picture) = self.inline_html(&tag, &mut runs) {
                        flush(&mut runs, &mut parts);
                        parts.push(picture);
                    }
                }
                Event::Start(Tag::Emphasis) => self.marks.push(Mark::Italic),
                Event::Start(Tag::Strong) => self.marks.push(Mark::Bold),
                Event::Start(Tag::Strikethrough) => self.marks.push(Mark::Strike),
                Event::End(TagEnd::Emphasis) => self.unmark(&Mark::Italic),
                Event::End(TagEnd::Strong) => self.unmark(&Mark::Bold),
                Event::End(TagEnd::Strikethrough) => self.unmark(&Mark::Strike),
                Event::Start(Tag::Link {
                    link_type,
                    dest_url,
                    ..
                }) => {
                    let is_wiki = matches!(link_type, LinkType::WikiLink { .. });
                    let target = match link_type {
                        LinkType::Email => format!("mailto:{dest_url}"),
                        _ => dest_url.to_string(),
                    };
                    if let Some(href) = self.link(&target, is_wiki) {
                        self.marks.push(Mark::Link(href));
                    }
                }
                Event::End(TagEnd::Link) => {
                    self.marks.retain(|mark| !matches!(mark, Mark::Link(_)));
                }
                Event::Start(Tag::Image {
                    link_type,
                    dest_url,
                    ..
                }) => {
                    self.next += 1;
                    let alt = self.description();
                    let is_wiki = matches!(link_type, LinkType::WikiLink { .. });
                    let alt = match is_wiki && alt == *dest_url {
                        true => "",
                        false => &alt,
                    };
                    flush(&mut runs, &mut parts);
                    parts.push(self.picture(&dest_url, alt, is_wiki));
                }
                _ => break,
            }
            self.next += 1;
        }
        flush(&mut runs, &mut parts);
        parts
    }

    fn push_with(&self, runs: &mut Vec<Run>, text: &str, mark: Mark) {
        let marks: Vec<Mark> = self.marks.iter().cloned().chain([mark]).collect();
        push(runs, text, &marks, false);
    }

    /// Ends the innermost such style.
    fn unmark(&mut self, mark: &Mark) {
        if let Some(index) = self.marks.iter().rposition(|other| other == mark) {
            self.marks.remove(index);
        }
    }

    /// The text of a picture, up to its end, which it leaves in place.
    fn description(&mut self) -> String {
        let mut alt = String::new();
        let mut depth = 0;
        while let Some(event) = self.peek() {
            match event {
                Event::Start(_) => depth += 1,
                Event::End(_) if depth == 0 => break,
                Event::End(_) => depth -= 1,
                Event::Text(text) | Event::Code(text) | Event::InlineMath(text) => {
                    alt.push_str(text);
                }
                Event::SoftBreak | Event::HardBreak => alt.push(' '),
                _ => {}
            }
            self.next += 1;
        }
        alt
    }

    /// Where a link leads after the import, or `None` if only its text can stay.
    fn link(&mut self, target: &str, is_wiki: bool) -> Option<String> {
        if is_valid_link(target) && !target.starts_with("page:") {
            return Some(target.to_owned());
        }
        let has_scheme = target.split_once(':').is_some_and(|(scheme, _)| {
            !scheme.is_empty() && scheme.chars().all(|c| c.is_ascii_alphanumeric())
        });
        let path = match (has_scheme, is_wiki) {
            (true, _) => None,
            (false, true) => self.find_note(target),
            (false, false) => resolve(self.path, target),
        };
        if let Some(path) = &path {
            if let Some(id) = self.lesson(path) {
                return Some(format!("page:{id}"));
            }
            let is_folder = self.around.paths.range(format!("{path}/")..).next();
            let is_folder = is_folder.is_some_and(|other| other.starts_with(&format!("{path}/")));
            if let Some(base) = self.around.base_url
                && (is_folder || self.around.paths.contains(path))
            {
                let href = format!("{base}{}", encode(path));
                return is_valid_link(&href).then_some(href);
            }
        }
        self.problem(format!(
            "A link leads nowhere here, so only its text was kept: {target}"
        ));
        None
    }

    /// The lesson made from this note, named with or without its ending, or by its folder.
    fn lesson(&self, path: &str) -> Option<&String> {
        let lessons = self.around.lessons;
        let endings = [
            "",
            ".md",
            ".markdown",
            "/README.md",
            "/readme.md",
            "/index.md",
        ];
        let paths = endings.map(|ending| format!("{path}{ending}"));
        paths
            .iter()
            .find_map(|path| lessons.get(path.trim_start_matches('/')))
    }

    /// `[[Name]]` means the note with that name, wherever it is.
    fn find_note(&self, name: &str) -> Option<String> {
        let name = name.split('#').next().unwrap_or_default();
        let name = name.trim_end_matches(".md").to_lowercase();
        let is_match = |path: &&String| {
            let path = path.to_lowercase();
            let stem = path.trim_end_matches(".md").trim_end_matches(".markdown");
            stem == name || stem.ends_with(&format!("/{name}"))
        };
        (!name.is_empty())
            .then(|| self.around.lessons.keys().find(is_match).cloned())
            .flatten()
    }

    fn picture(&mut self, target: &str, alt: &str, is_wiki: bool) -> Part {
        let path = match is_wiki {
            true => {
                let end = format!("/{}", target.to_lowercase());
                let is_match = |path: &&String| format!("/{}", path.to_lowercase()).ends_with(&end);
                self.around.paths.iter().find(is_match).cloned()
            }
            false => resolve(self.path, target),
        };
        let path = path.filter(|path| self.around.paths.contains(path) && is_image_file(path));
        if let Some(path) = path {
            let data = json!({ "file": path, "alt": alt });
            self.result.pictures.insert(path);
            return Part::Other("image", data);
        }
        let name = if alt.trim().is_empty() { target } else { alt };
        if is_valid_link(target) && !target.starts_with("page:") {
            self.problem(format!(
                "A picture on another website became a link: {target}"
            ));
            let marks = vec![Mark::Link(target.to_owned())];
            let text = name.to_owned();
            return Part::Text(vec![Run { text, marks }]);
        }
        self.problem(format!("A picture was not found: {target}"));
        Part::Text(vec![text_run(&format!("[Picture: {name}]"))])
    }

    fn html(&mut self, html: &str, parts: &mut Vec<Part>) {
        let html = html.trim();
        let (tags, text) = split_html(html);
        if text.trim().is_empty() {
            // Often only there to center or resize a picture.
            for tag in tags.iter().filter(|tag| tag_name(tag) == "img") {
                let source = attribute(tag, "src").unwrap_or_default();
                let alt = attribute(tag, "alt").unwrap_or_default();
                let picture = self.picture(&source, &alt, false);
                parts.push(picture);
            }
            let plain = ["img", "p", "div", "a", "br", "center", "span", "picture"];
            let is_known = |tag: &&str| {
                let name = tag_name(tag);
                tag.starts_with("<!--") || plain.contains(&name.as_str())
            };
            if tags.iter().all(is_known) {
                if tags.iter().any(|tag| tag.starts_with("<!--")) {
                    self.problem("Hidden comments were left out");
                }
                return;
            }
        }
        self.problem("HTML was kept as code");
        parts.push(Part::Other(
            "code",
            json!({ "code": html, "language": "html" }),
        ));
    }

    /// One tag inside a text. Returns a picture if it is one.
    fn inline_html(&mut self, tag: &str, runs: &mut Vec<Run>) -> Option<Part> {
        let mark = match tag_name(tag).as_str() {
            _ if tag.starts_with("<!--") => {
                self.problem("Hidden comments were left out");
                return None;
            }
            "br" => {
                push(runs, "\n", &self.marks, false);
                return None;
            }
            "img" => {
                let source = attribute(tag, "src").unwrap_or_default();
                let alt = attribute(tag, "alt").unwrap_or_default();
                return Some(self.picture(&source, &alt, false));
            }
            "b" | "strong" => Mark::Bold,
            "i" | "em" => Mark::Italic,
            "s" | "del" => Mark::Strike,
            "code" | "kbd" => Mark::Code,
            _ => {
                self.problem("HTML inside a sentence was kept as text");
                push(runs, tag, &self.marks, false);
                return None;
            }
        };
        match tag.starts_with("</") {
            true => self.unmark(&mark),
            false => self.marks.push(mark),
        }
        None
    }
}

/// Details such as `title: …` between two lines of `---` at the very top. The parser could
/// find them too, but it also takes text between two dividers further down for them.
fn split_front_matter(text: &str) -> (&str, &str) {
    let mut lines = text.split_inclusive('\n');
    let is_fence = |line: &str| line.trim_end() == "---";
    let mut end = 0;
    if let Some(first) = lines.next().filter(|line| is_fence(line)) {
        end += first.len();
        let start = end;
        for (index, line) in lines.enumerate() {
            if is_fence(line) {
                return (&text[start..end], &text[end + line.len()..]);
            }
            if index == 0 && !line.contains(':') {
                break;
            }
            end += line.len();
        }
    }
    ("", text)
}

fn is_inline(tag: &Tag) -> bool {
    matches!(
        tag,
        Tag::Emphasis | Tag::Strong | Tag::Strikethrough | Tag::Link { .. } | Tag::Image { .. }
    )
}

fn text_run(text: &str) -> Run {
    Run {
        text: text.to_owned(),
        marks: Vec::new(),
    }
}

fn equation(latex: &str) -> Part {
    let latex = latex.trim();
    Part::Other("equation", json!({ "latex": latex, "display": true }))
}

/// The path that `target`, written in the file at `from`, means.
fn resolve(from: &str, target: &str) -> Option<String> {
    let target = target.split(['#', '?']).next().unwrap_or_default();
    let target = decode(target);
    if target.is_empty() {
        return None;
    }
    let mut parts: Vec<&str> = match target.starts_with('/') {
        true => Vec::new(),
        false => from.split('/').collect(),
    };
    // The file's own name.
    parts.pop();
    for part in target.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    Some(parts.join("/"))
}

/// Undoes `%20` and the like. Text that is not valid stays as it is.
fn decode(text: &str) -> String {
    let mut bytes = Vec::new();
    let mut rest = text.as_bytes();
    while let [first, after @ ..] = rest {
        let hex = after.get(..2).and_then(|hex| std::str::from_utf8(hex).ok());
        let byte = hex.and_then(|hex| u8::from_str_radix(hex, 16).ok());
        match (first, byte) {
            (b'%', Some(byte)) => {
                bytes.push(byte);
                rest = &after[2..];
            }
            _ => {
                bytes.push(*first);
                rest = after;
            }
        }
    }
    String::from_utf8(bytes).unwrap_or_else(|_| text.to_owned())
}

fn encode(path: &str) -> String {
    let mut encoded = String::new();
    for byte in path.bytes() {
        match byte {
            b'/' | b'-' | b'_' | b'.' | b'~' => encoded.push(byte.into()),
            _ if byte.is_ascii_alphanumeric() => encoded.push(byte.into()),
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    encoded
}

/// Tags and comments, and the text around them. Only good enough to tell pictures from the
/// rest; nothing from here is ever used as HTML.
fn split_html(html: &str) -> (Vec<&str>, String) {
    let mut tags = Vec::new();
    let mut text = String::new();
    let mut rest = html;
    while let Some(start) = rest.find('<') {
        text.push_str(&rest[..start]);
        rest = &rest[start..];
        let end = match rest.starts_with("<!--") {
            true => rest.find("-->").map(|end| end + 3),
            false => rest.find('>').map(|end| end + 1),
        };
        let (tag, after) = rest.split_at(end.unwrap_or(rest.len()));
        tags.push(tag);
        rest = after;
    }
    text.push_str(rest);
    (tags, text)
}

fn tag_name(tag: &str) -> String {
    let name = tag.trim_start_matches(['<', '/']);
    let end = name.find(|c: char| !c.is_ascii_alphanumeric());
    name[..end.unwrap_or(name.len())].to_ascii_lowercase()
}

fn attribute(tag: &str, name: &str) -> Option<String> {
    // Same length, because only ASCII letters change.
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(found) = lower[from..].find(name) {
        let start = from + found;
        from = start + name.len();
        let is_whole = lower[..start].ends_with(char::is_whitespace);
        let value = tag[from..].trim_start().strip_prefix('=');
        let (true, Some(value)) = (is_whole, value.map(str::trim_start)) else {
            continue;
        };
        let quoted = ['"', '\''].iter().find_map(|quote| {
            let value = value.strip_prefix(*quote)?;
            value.split(*quote).next()
        });
        let bare = || value.split(|c: char| c.is_whitespace() || c == '>').next();
        return quoted
            .or_else(bare)
            .map(|value| value.replace("&amp;", "&"));
    }
    None
}
