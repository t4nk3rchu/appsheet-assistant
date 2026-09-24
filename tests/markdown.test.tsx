import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../src/sidebar/Markdown";

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

describe("Markdown (Ask AI replies)", () => {
  it("renders a fenced code block as <pre>, keeping its lines", () => {
    const out = html("Nhánh A:\n```\nĐã Gửi → Xác Nhận\n  → Thi\n```\nafter");
    expect(out).toContain("<pre><code>Đã Gửi → Xác Nhận\n  → Thi</code></pre>");
    expect(out).toContain("<p>after</p>");
  });

  it("an unclosed fence (still streaming) runs to the end", () => {
    expect(html("```\nline 1\nline 2")).toContain("<pre><code>line 1\nline 2</code></pre>");
  });

  it("renders bullets, numbers, bold and inline code", () => {
    const out = html("- **Pass**: `mức_thưởng`\n- second\n\n1. one\n2. two");
    expect(out).toContain("<ul><li><strong>Pass</strong>: <code>mức_thưởng</code></li><li>second</li></ul>");
    expect(out).toContain("<ol><li>one</li><li>two</li></ol>");
  });

  it("never treats underscores or expression asterisks as emphasis", () => {
    const out = html("trạng_thái_thực_hiện is set to [a]*[b]*2");
    expect(out).not.toContain("<em>");
    expect(out).toContain("trạng_thái_thực_hiện is set to [a]*[b]*2");
  });

  it("still renders real *italic*", () => {
    expect(html("a *note* here")).toContain("a <em>note</em> here");
  });

  it("renders a table", () => {
    const out = html("| Col | Type |\n|---|---|\n| id | Text |");
    expect(out).toContain("<th>Col</th><th>Type</th>");
    expect(out).toContain("<td>id</td><td>Text</td>");
  });

  it("escapes HTML in the reply instead of rendering it", () => {
    const out = html('<img src=x onerror="alert(1)">');
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img");
  });

  it("only links http(s) URLs", () => {
    expect(html("[doc](https://x.io)")).toContain('<a href="https://x.io"');
    expect(html("[bad](javascript:alert(1))")).not.toContain("<a");
  });
});
