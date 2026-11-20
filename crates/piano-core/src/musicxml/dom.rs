//! Cây XML tối giản dựng từ quick-xml (MusicXML nhỏ, đọc cả cây vào bộ nhớ cho dễ duyệt).

use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};

#[derive(Debug, Default, Clone)]
pub(crate) struct Element {
    /// Tên cục bộ (bỏ tiền tố namespace).
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Element>,
    /// Text nối từ mọi đoạn text trực tiếp bên trong, đã trim.
    pub text: String,
}

impl Element {
    pub fn attr(&self, key: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    pub fn child(&self, name: &str) -> Option<&Element> {
        self.children.iter().find(|c| c.name == name)
    }

    pub fn children_named<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Element> + 'a {
        self.children.iter().filter(move |c| c.name == name)
    }

    pub fn has(&self, name: &str) -> bool {
        self.child(name).is_some()
    }

    /// Text của con đầu tiên tên `name`.
    pub fn child_text(&self, name: &str) -> Option<&str> {
        self.child(name).map(|c| c.text.as_str())
    }

    /// Số trong text của con `name`.
    pub fn child_num(&self, name: &str) -> Option<f64> {
        self.child_text(name)?.trim().parse().ok()
    }

    /// Đi theo đường dẫn tên con, trả về mọi phần tử khớp ở cuối đường dẫn.
    pub fn path<'a>(&'a self, path: &[&str]) -> Vec<&'a Element> {
        let mut cur = vec![self];
        for name in path {
            cur = cur
                .into_iter()
                .flat_map(|e| e.children.iter().filter(|c| c.name == *name))
                .collect();
        }
        cur
    }
}

fn local(name: &[u8]) -> String {
    let name = match name.iter().rposition(|&b| b == b':') {
        Some(i) => &name[i + 1..],
        None => name,
    };
    String::from_utf8_lossy(name).into_owned()
}

fn element(e: &BytesStart) -> Result<Element, String> {
    let mut attrs = Vec::new();
    for a in e.attributes().with_checks(false) {
        let a = a.map_err(|e| e.to_string())?;
        let value = a
            .unescape_value()
            .map(|v| v.into_owned())
            .unwrap_or_else(|_| String::from_utf8_lossy(&a.value).into_owned());
        attrs.push((local(a.key.as_ref()), value));
    }
    Ok(Element {
        name: local(e.name().as_ref()),
        attrs,
        ..Default::default()
    })
}

fn finish(mut e: Element) -> Element {
    let trimmed = e.text.trim();
    if trimmed.len() != e.text.len() {
        e.text = trimmed.to_string();
    }
    e
}

/// Đọc chuỗi XML thành cây; trả về phần tử gốc.
pub(crate) fn parse(xml: &str) -> Result<Element, String> {
    let mut reader = Reader::from_str(xml);
    let mut stack: Vec<Element> = Vec::new();
    loop {
        match reader.read_event().map_err(|e| e.to_string())? {
            Event::Start(e) => stack.push(element(&e)?),
            Event::Empty(e) => {
                let el = element(&e)?;
                match stack.last_mut() {
                    Some(parent) => parent.children.push(el),
                    None => return Ok(el),
                }
            }
            Event::End(_) => {
                let el = finish(stack.pop().ok_or("thẻ đóng thừa")?);
                match stack.last_mut() {
                    Some(parent) => parent.children.push(el),
                    None => return Ok(el),
                }
            }
            Event::Text(t) => {
                if let Some(top) = stack.last_mut() {
                    let s = t.xml_content().map_err(|e| e.to_string())?;
                    top.text.push_str(&s);
                }
            }
            Event::CData(t) => {
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&String::from_utf8_lossy(&t));
                }
            }
            Event::GeneralRef(r) => {
                if let Some(top) = stack.last_mut() {
                    if let Ok(Some(c)) = r.resolve_char_ref() {
                        top.text.push(c);
                    } else {
                        let name = r.decode().map_err(|e| e.to_string())?;
                        top.text.push_str(match name.as_ref() {
                            "amp" => "&",
                            "lt" => "<",
                            "gt" => ">",
                            "quot" => "\"",
                            "apos" => "'",
                            _ => "",
                        });
                    }
                }
            }
            Event::Eof if stack.is_empty() => return Err("không có phần tử XML nào".into()),
            Event::Eof => return Err("hết file trước khi đóng phần tử gốc".into()),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_tree_with_text_attrs_and_entities() {
        let root = parse(
            r#"<?xml version="1.0"?><!DOCTYPE x><a k="v &amp; w"><b>1</b><c/><b> Tom &amp; Jerry &#65; </b></a>"#,
        )
        .unwrap();
        assert_eq!(root.name, "a");
        assert_eq!(root.attr("k"), Some("v & w"));
        assert_eq!(root.children_named("b").count(), 2);
        assert_eq!(root.child_num("b"), Some(1.0));
        assert_eq!(root.children[2].text, "Tom & Jerry A");
        assert!(root.has("c"));
    }
}
