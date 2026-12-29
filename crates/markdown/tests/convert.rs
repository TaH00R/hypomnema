use std::collections::{BTreeMap, BTreeSet};

use hypomnema_markdown::{Converted, Surroundings, convert};
use hypomnema_schema::{PAGE_SCHEMA_VERSION, Page, Status, Visibility, validate_page};
use serde_json::{Map, Value, json};

const PATHS: [&str; 5] = [
    "img/my map.png",
    "img/film.mp4",
    "maths/plot.svg",
    "src/main.py",
    "maths/vectors.md",
];

fn run(text: &str) -> Converted {
    let ids = [
        ("maths/vectors.md", "p_1"),
        ("maths/this.md", "p_2"),
        ("models/README.md", "p_3"),
    ];
    let lessons: BTreeMap<_, _> = ids.map(|(path, id)| (path.into(), id.into())).into();
    let paths: BTreeSet<_> = PATHS.map(String::from).into();
    let around = Surroundings {
        lessons: &lessons,
        paths: &paths,
        base_url: Some("https://github.com/ada/notes/blob/main/"),
    };
    let converted = convert("maths/this.md", text, &around);
    let page = Page {
        schema_version: PAGE_SCHEMA_VERSION,
        id: "p".into(),
        slug: "p".into(),
        title: "T".into(),
        visibility: Visibility::Private,
        status: Status::Draft,
        blocks: converted.blocks.clone(),
        extra: Map::new(),
    };
    assert_eq!(validate_page(&page), [], "{text}");
    converted
}

/// `[type, data]` of each block, and the problems.
fn blocks(text: &str) -> (Vec<Value>, Vec<String>) {
    let Converted {
        blocks, problems, ..
    } = run(text);
    let blocks = blocks.into_iter().map(|b| json!([b.kind, b.data]));
    (blocks.collect(), problems.into_iter().collect())
}

/// For notes that convert without any problem.
fn clean(text: &str) -> Value {
    let (blocks, problems) = blocks(text);
    assert!(problems.is_empty(), "{problems:?}");
    blocks.into()
}

fn t(text: &str) -> Value {
    json!([{ "text": text }])
}

#[test]
fn the_first_heading_becomes_the_title() {
    let result = run("# Linear *algebra*\n\n## Vectors\n\nText");
    assert_eq!(result.title.as_deref(), Some("Linear algebra"));
    assert_eq!(
        result.blocks[0].data,
        json!({"level": 2, "text": t("Vectors")})
    );
    // More of them, so everything moves down.
    let result = run("# A\n# B\n## C");
    let levels: Vec<_> = result.blocks.iter().map(|b| &b.data["level"]).collect();
    assert_eq!(levels, [2, 3]);
    let result = run("Intro\n\n# A");
    assert_eq!(result.title, None);

    let result = run("---\ntitle: \"Front\"\ntags:\n  - a: b\nid: 7\n---\n# Front\nText");
    assert_eq!(result.title.as_deref(), Some("Front"));
    assert_eq!(result.blocks.len(), 1);
    let problems: Vec<_> = result.problems.into_iter().collect();
    assert_eq!(problems, ["Details at the top were left out: tags, id"]);

    // Text between dividers is not hidden details, at the top or further down.
    for text in [
        "a\n\n---\nTitle: b\n\n---\nc",
        "---\nb\n\n---\nc",
        "---\nTitle: b",
    ] {
        let result = run(text);
        let all = serde_json::to_string(&result.blocks).unwrap();
        assert!(all.contains('b') && result.problems.is_empty(), "{all}");
    }
}

#[test]
fn styles_and_formulas_stay() {
    assert_eq!(
        clean("a **b *c*** ~~d~~ `e` $x_1$ f  \ng\nh <https://a.b/c> <b>i</b><br>j"),
        json!([["paragraph", {"text": [
            {"text": "a "},
            {"text": "b ", "marks": [{"type": "bold"}]},
            {"text": "c", "marks": [{"type": "bold"}, {"type": "italic"}]},
            {"text": " "},
            {"text": "d", "marks": [{"type": "strike"}]},
            {"text": " "},
            {"text": "e", "marks": [{"type": "code"}]},
            {"text": " "},
            {"text": "x_1", "marks": [{"type": "math"}]},
            {"text": " f\ng h "},
            {"text": "https://a.b/c", "marks": [{"type": "link", "href": "https://a.b/c"}]},
            {"text": " "},
            {"text": "i", "marks": [{"type": "bold"}]},
            {"text": "\nj"},
        ]}]])
    );
    assert_eq!(
        clean("So $$a = b$$ holds.\n\n```math\nc\n```\n\n***"),
        json!([
            ["paragraph", {"text": t("So")}],
            ["equation", {"latex": "a = b", "display": true}],
            ["paragraph", {"text": t("holds.")}],
            ["equation", {"latex": "c", "display": true}],
            ["divider", {}],
        ])
    );
    // Prices are not formulas.
    assert_eq!(
        clean("$5 and $10"),
        json!([["paragraph", {"text": t("$5 and $10")}]])
    );
}

#[test]
fn lists_keep_their_kind_and_depth() {
    assert_eq!(
        clean("3. a\n4. b\n   - c\n     - d\n\n- [x] done\n- [ ] open"),
        json!([
            ["list", {"style": "number", "start": 3, "items": [
                {"text": t("a")},
                {"text": t("b"), "list": {"style": "bullet", "items": [
                    {"text": t("c"), "list": {"style": "bullet", "items": [{"text": t("d")}]}},
                ]}},
            ]}],
            ["list", {"style": "check", "items": [
                {"text": t("done"), "checked": true}, {"text": t("open"), "checked": false},
            ]}],
        ])
    );
    assert_eq!(
        clean("- a\n\n  more\n\n- [x] b"),
        json!([["list", {"style": "bullet", "items": [
            {"text": t("a\nmore")}, {"text": t("☑ b")},
        ]}]])
    );
}

#[test]
fn code_in_a_list_goes_below_its_item_and_numbers_go_on() {
    let (blocks, problems) = blocks("1. a\n   ```sh\n   run\n   ```\n   after\n2. b");
    let expected = json!([
        ["list", {"style": "number", "items": [{"text": t("a")}]}],
        ["code", {"code": "run", "language": "sh"}],
        ["paragraph", {"text": t("after")}],
        ["list", {"style": "number", "start": 2, "items": [{"text": t("b")}]}],
    ]);
    assert_eq!(Value::from(blocks), expected);
    assert_eq!(problems.len(), 1);
}

#[test]
fn tables_quotes_and_boxes() {
    assert_eq!(
        clean("|a|b|\n|-|-:|\n|`x`||\n\n> q\n>\n> r\n\n> [!IMPORTANT]\n> Read *this*."),
        json!([
            ["table", {"header": true, "align": [null, "right"], "rows": [
                [t("a"), t("b")],
                [[{"text": "x", "marks": [{"type": "code"}]}], []],
            ]}],
            ["quote", {"text": t("q\nr")}],
            ["callout", {"kind": "note", "title": "Important", "text": [
                {"text": "Read "}, {"text": "this", "marks": [{"type": "italic"}]}, {"text": "."},
            ]}],
        ])
    );
}

#[test]
fn links_lead_to_lessons_or_to_the_repository() {
    let href = |text: &str| {
        let (blocks, problems) = blocks(text);
        let mark = &blocks[0][1]["text"][0]["marks"][0]["href"];
        (mark.as_str().unwrap_or("none").to_owned(), problems.len())
    };
    let lesson = |id: &str| (format!("page:{id}"), 0);
    assert_eq!(href("[v](vectors.md#length)"), lesson("p_1"));
    assert_eq!(href("[v](./vectors)"), lesson("p_1"));
    assert_eq!(href("[v](/maths/../maths/vectors.md)"), lesson("p_1"));
    assert_eq!(href("[m](../models/)"), lesson("p_3"));
    assert_eq!(href("[[Vectors]]"), lesson("p_1"));
    let base = "https://github.com/ada/notes/blob/main/";
    assert_eq!(
        href("[c](../src/main.py)"),
        (format!("{base}src/main.py"), 0)
    );
    assert_eq!(
        href("[c](../img/my%20map.png)"),
        (format!("{base}img/my%20map.png"), 0)
    );
    for bad in [
        "gone.md",
        "../../x",
        "#here",
        "javascript:alert(1)",
        "page:p_1",
        "file:///x",
    ] {
        assert_eq!(href(&format!("[x]({bad})")), ("none".into(), 1), "{bad}");
    }
    assert_eq!(
        blocks("[[Gone]]").0,
        [json!(["paragraph", {"text": t("Gone")}])]
    );
}

#[test]
fn pictures_are_found_wherever_they_are_named() {
    let map = |alt: &str| json!(["image", {"file": "img/my map.png", "alt": alt}]);
    for (text, alt) in [
        ("![A *map*](<../img/my map.png>)", "A map"),
        ("![A map](../img/my%20map.png?raw=true \"T\")", "A map"),
        (
            "<p align=\"center\">\n<img width=50 SRC='../img/my map.png' alt=\"A map\"/>\n</p>",
            "A map",
        ),
        ("![[my map.png]]", ""),
    ] {
        assert_eq!(clean(text), json!([map(alt)]), "{text}");
        assert_eq!(Vec::from_iter(run(text).pictures), ["img/my map.png"]);
    }
    let (split, _) = blocks("Look: ![A map](../img/my%20map.png) here");
    let text = |text: &str| json!(["paragraph", {"text": t(text)}]);
    assert_eq!(split, [text("Look:"), map("A map"), text("here")]);

    let (web, problems) = blocks("![Chart](https://a.b/c.png)");
    let link = json!([{"text": "Chart", "marks": [{"type": "link", "href": "https://a.b/c.png"}]}]);
    assert_eq!(web, [json!(["paragraph", {"text": link}])]);
    assert_eq!(problems.len(), 1);
    for missing in [
        "![M](gone.png)",
        "![M](../img/film.mp4)",
        "![M](../../../etc/x.png)",
    ] {
        let (gone, problems) = blocks(missing);
        assert_eq!(gone, [text("[Picture: M]")]);
        assert_eq!(problems.len(), 1);
    }
}

#[test]
fn html_and_footnotes_are_not_lost() {
    let (html, problems) = blocks("<details>\n<summary>More</summary>\nText\n</details>");
    let code = "<details>\n<summary>More</summary>\nText\n</details>";
    assert_eq!(html, [json!(["code", {"code": code, "language": "html"}])]);
    assert_eq!(problems, ["HTML was kept as code"]);
    let (hidden, problems) = blocks("a\n\n<!-- secret -->\n\nb<!-- c -->");
    assert_eq!(hidden.len(), 2);
    assert_eq!(problems, ["Hidden comments were left out"]);
    assert_eq!(
        clean("As shown[^1].\n\n[^1]: By Ada."),
        json!([
            ["paragraph", {"text": t("As shown[1].")}],
            ["paragraph", {"text": t("[1] By Ada.")}],
        ])
    );
}

/// Puts pieces of Markdown together in many ways. Every result must be valid, and every word
/// must still be somewhere. (Markdown itself ignores cells beyond the width of a table, so tables
/// start on a new line here.)
#[test]
fn no_mixture_loses_words_or_breaks_a_page() {
    const PIECES: [&str; 24] = [
        "WORD",
        "\n",
        "\n\n",
        "- ",
        "  - ",
        "1. ",
        "> ",
        "# ",
        "```\n",
        "`",
        "**",
        "*",
        "~~",
        "\n| WORD | WORD |\n|---|---|\n| WORD | WORD |\n",
        "$",
        "$$",
        "[WORD](x.md)",
        "    ",
        "![WORD](../img/my%20map.png)",
        "- [x] ",
        "> [!NOTE]\n> ",
        "[^1]",
        "\n\n[^1]: ",
        "<b>",
    ];
    // Always the same numbers.
    let mut state = 7_u64;
    let mut random = |below: usize| {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (state >> 33) as usize % below
    };
    for _ in 0..100_000 {
        let mut count = 0;
        let mut text = String::new();
        for _ in 0..random(14) + 1 {
            let mut piece = PIECES[random(PIECES.len())].to_owned();
            while piece.contains("WORD") {
                count += 1;
                piece = piece.replacen("WORD", &format!("w{count}x"), 1);
            }
            text.push_str(&piece);
        }
        let result = run(&text);
        let mut all = result.title.unwrap_or_default();
        all.push_str(&serde_json::to_string(&result.blocks).unwrap());
        // Or the author is told about it.
        all.extend(result.problems);
        for n in 1..=count {
            let word = format!("w{n}x");
            assert!(all.contains(&word), "{word} is lost from {text:?}: {all}");
        }
    }
}
