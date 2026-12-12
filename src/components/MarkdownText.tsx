import type { ReactNode } from 'react';

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**'))
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`'))
      return <code key={index}>{part.slice(1, -1)}</code>;
    return part;
  });
}

function markdownBlock(block: string, index: number) {
  const lines = block.split('\n');
  if (
    lines.length > 2 &&
    lines.every((line) => /^\|.*\|\s*$/.test(line)) &&
    /^\|[\s:|\-]+\|\s*$/.test(lines[1])
  ) {
    const cells = (row: string) =>
      row
        .trim()
        .slice(1, -1)
        .split('|')
        .map((value) => value.trim());
    return (
      <div className="markdown-table" key={index}>
        <table>
          <thead>
            <tr>
              {cells(lines[0]).map((value, column) => (
                <th key={column}>{inline(value)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.slice(2).map((line, row) => (
              <tr key={row}>
                {cells(line).map((value, column) => (
                  <td key={column}>{inline(value)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (lines.every((line) => /^\s*[-*+]\s+/.test(line))) {
    return (
      <ul key={index}>
        {lines.map((line, row) => (
          <li key={row}>{inline(line.replace(/^\s*[-*+]\s+/, ''))}</li>
        ))}
      </ul>
    );
  }
  if (lines.every((line) => /^\s*\d+\.\s+/.test(line))) {
    return (
      <ol key={index}>
        {lines.map((line, row) => (
          <li key={row}>{inline(line.replace(/^\s*\d+\.\s+/, ''))}</li>
        ))}
      </ol>
    );
  }
  return (
    <div className="markdown-block" key={index}>
      {lines.map((line, row) => {
        const heading = /^#{1,6}\s+(.+)$/.exec(line);
        if (heading) return <h3 key={row}>{inline(heading[1])}</h3>;
        const quote = /^>\s*(.+)$/.exec(line);
        if (quote) return <blockquote key={row}>{inline(quote[1])}</blockquote>;
        return <div key={row}>{inline(line)}</div>;
      })}
    </div>
  );
}

export function MarkdownText({ text }: { text: string }) {
  return (
    <div className="safe-markdown">
      {text
        .trim()
        .split(/\r?\n\s*\r?\n/)
        .map(markdownBlock)}
    </div>
  );
}
